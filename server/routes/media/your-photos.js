import constants from '../../utils/constants.js'
import fs from 'node:fs'
import path from 'node:path'
import dirname from '../../../dirname.cjs'
import { getUploadContainerClient } from '../../services/blob-storage.js'
import provenanceChecker from '../../services/provenance-checker.js'
import { addSirIdToQueryString, hasValidSirId, getExistingUploads, setExistingUploads, getThumbnailsBySirId, removeThumbnailFromSession, getInvalidSirIdRedirectUrl } from '../../utils/upload-session-helpers.js'

const MAX_PHOTOS = 5

const updateProvenance = async request => {
  const thumbnails = getThumbnailsBySirId(request)
  await Promise.all(thumbnails.map(async photo => {
    if (photo.provenance?.status !== 'pending') return
    const previous = photo.provenance
    const result = await provenanceChecker.check(previous)
    if (result.status !== 'pending') {
      try {
        const container = await getUploadContainerClient()
        await container.getBlockBlobClient(previous.blobPath).deleteIfExists()
      } catch (error) {
        console.error('Unable to delete provenance input blob')
        result.blobPath = previous.blobPath
      }
    }
    photo.provenance = result
  }))
  setExistingUploads(request, getExistingUploads(request))
  return thumbnails
}

const handlers = {
  get: async (request, h) => {
    if (!(await hasValidSirId(request))) {
      const redirectUrl = getInvalidSirIdRedirectUrl(request, constants.routes)
      return h.redirect(redirectUrl)
    }

    const { sirid } = request.query
    const thumbnails = await updateProvenance(request)
    const remainingPhotos = MAX_PHOTOS - thumbnails.length
    return h.view(constants.views.YOUR_PHOTOS, {
      thumbnails: thumbnails.map((files, index) => ({
        ...files,
        filename: files.finalFilename.split('/').pop(),
        provenance: files.provenance && {
          ...files.provenance,
          displayResult: files.provenance.result && JSON.stringify(files.provenance.result, null, 2)
        },
        index
      })),
      remainingPhotos,
      sirid,
      provenancePending: thumbnails.some(photo => photo.provenance?.status === 'pending'),
      backLinkHref: `${constants.routes.ADD_A_PHOTO}?sirid=${sirid}`
    })
  },

  provenance: async (request, h) => {
    if (!(await hasValidSirId(request))) return h.response({ error: 'Session expired' }).code(401)
    const thumbnails = await updateProvenance(request)
    return h.response(thumbnails.map(photo => ({
      status: photo.provenance?.status,
      result: photo.provenance?.result
    }))).header('Cache-Control', 'no-store')
  },

  post: async (request, h) => {
    if (!(await hasValidSirId(request))) {
      const redirectUrl = getInvalidSirIdRedirectUrl(request, constants.routes)
      return h.redirect(redirectUrl)
    }

    const imageIndex = Number.parseInt(request.payload.imageIndex, 10)
    const removed = removeThumbnailFromSession(request, imageIndex)

    if (removed) {
      try {
        const containerClient = await getUploadContainerClient()

        if (removed.provenance?.blobPath) {
          await containerClient.getBlockBlobClient(removed.provenance.blobPath).deleteIfExists()
        }

        // Delete the original image
        await containerClient.getBlockBlobClient(removed.finalFilename).deleteIfExists()

        // Delete the thumbnail from the thumbnails container
        const thumbBlobPath = removed.thumbnailBlobPath
        await containerClient.getBlockBlobClient(thumbBlobPath).deleteIfExists()

        // Delete local thumbnail file
        const localThumbPath = path.join(dirname, 'server/public/build', removed.thumbLoc.replace(/^\//, ''))
        if (fs.existsSync(localThumbPath)) {
          fs.unlinkSync(localThumbPath)
        }
      } catch (err) {
        console.error('Error removing image:', err)
      }
    }

    const redirectUrl = addSirIdToQueryString(request, constants.routes.YOUR_PHOTOS)
    return h.redirect(redirectUrl)
  }
}

export default [
  {
    method: 'GET',
    path: `${constants.routes.YOUR_PHOTOS}/provenance`,
    handler: handlers.provenance,
    options: { auth: false }
  },
  {
    method: 'GET',
    path: constants.routes.YOUR_PHOTOS,
    handler: handlers.get,
    options: {
      auth: false
    }
  },
  {
    method: 'POST',
    path: constants.routes.YOUR_PHOTOS,
    handler: handlers.post,
    options: {
      auth: false
    }
  }
]
