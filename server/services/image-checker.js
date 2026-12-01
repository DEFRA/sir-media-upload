import { getUploadContainerClient } from './blob-storage.js'
import config from '../utils/config.js'
import wreck from '@hapi/wreck'

const AI_FAIL_SEVERITY = 8
const AI_REVIEW_SEVERITIES = new Set([4, 6])

const tokenEndpoint = `https://login.microsoftonline.com/${config.apimAITenantId}/oauth2/v2.0/token`
const contentSafetyAPIMEndpoint = `https://${config.apimAIEndpoint}/contentsafety/image:analyze/v1.0?api-version=2024-09-01`

const getAccessToken = async () => {
  try {
    const formData = {
      grant_type: 'client_credentials',
      scope: config.apimAIScope,
      client_id: config.apimAIClientId,
      client_secret: config.apimAISecret
    }

    const response = await wreck.post(tokenEndpoint, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      payload: new URLSearchParams(formData).toString(),
      json: true
    })

    return response.payload.access_token
  } catch (err) {
    console.error('Error fetching access token from Azure AD', err)
    return null
  }
}

const callAIContentSafetyAPIM = async (accessToken, imageUrl) => {
  try {
    const response = await wreck.post(contentSafetyAPIMEndpoint, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      payload: JSON.stringify({
        image: { blobUrl: imageUrl },
        categories: ['Hate', 'SelfHarm', 'Sexual', 'Violence'],
        outputType: 'FourSeverityLevels'
      }),
      json: true
    })

    return response.payload
  } catch (err) {
    const apiError = err.data?.payload?.error
    const message = apiError?.message ?? err.message
    console.error('Error calling AI Content Safety API', JSON.stringify({
      statusCode: err.output?.statusCode,
      code: apiError?.code,
      message: message.replace(/https?:\/\/\S+/gi, '[URL omitted]'),
      requestId: err.data?.headers?.['apim-request-id'],
      correlationId: err.data?.headers?.['x-correlation-id']
    }))
    return null
  }
}

const isViolenceCategory = category => (category ?? '').toLowerCase().trim() === 'violence'

const shouldBlockCategory = ({ category, severity }) => {
  if (severity === AI_FAIL_SEVERITY) {
    return true
  }

  if (!AI_REVIEW_SEVERITIES.has(severity)) {
    return false
  }

  return !isViolenceCategory(category)
}

const shouldBlockImage = (imageResult = {}) => {
  const categories = imageResult.categoriesAnalysis ?? []
  return categories.some(shouldBlockCategory)
}

const buildAIFailResult = (errorMessage = 'AI validation failed') => ({
  categoriesAnalysis: [{ category: 'AIFail', severity: AI_FAIL_SEVERITY }],
  severityScores: `AIFail:${AI_FAIL_SEVERITY}`,
  shouldBlock: true,
  error: errorMessage
})

const validateSingleImage = async (containerClient, image, accessToken) => {
  const imageUrl = containerClient.getBlobClient(image.finalFilename).url
  const blobUrl = new URL(imageUrl)
  console.log(`Calling Content Safety API using blob URL: ${blobUrl.origin}${blobUrl.pathname} (Content Safety managed identity required)`)
  const result = await callAIContentSafetyAPIM(accessToken, imageUrl)

  if (!result?.categoriesAnalysis) {
    throw new Error('Unexpected response from Azure Content Safety API')
  }

  const categories = result.categoriesAnalysis
  const scores = categories.map(({ category, severity }) => `${category}:${severity}`).join(', ')
  console.log(`Content Safety severity scores for ${image.finalFilename}: ${scores}`)

  return {
    ...result,
    severityScores: scores,
    shouldBlock: shouldBlockImage(result)
  }
}

const validateWithRetry = async (containerClient, image, accessToken, maxRetries = 3) => {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await validateSingleImage(containerClient, image, accessToken)
    } catch (error) {
      console.log(`Content Safety API attempt ${attempt}/${maxRetries} failed for ${image.finalFilename}: ${error.message}`)
      if (attempt < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, attempt * 100))
      }
    }
  }

  console.log(`Content Safety severity scores for ${image.finalFilename}: AIFail:${AI_FAIL_SEVERITY}`)
  return buildAIFailResult('Content Safety API failed after 3 attempts')
}

const validate = async (thumbnails = []) => {
  if (thumbnails.length === 0) {
    return { success: true, skipped: true }
  }

  const containerClient = await getUploadContainerClient()

  if (!containerClient) {
    return { success: true, skipped: true }
  }

  const accessToken = await getAccessToken()

  if (!accessToken) {
    return { success: true, skipped: true }
  }

  const response = await Promise.all(
    thumbnails.map(async (image) => {
      return await validateWithRetry(containerClient, image, accessToken)
    })
  )

  return {
    success: true,
    skipped: false,
    response,
    shouldBlockAny: response.some(image => image.shouldBlock)
  }
}

export default {
  validate,
  shouldBlockImage,
  validateWithRetry
}
