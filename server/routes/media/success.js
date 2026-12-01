import constants from '../../utils/constants.js'
import fs from 'node:fs'
import { getUploadContainerClient } from '../../services/blob-storage.js'
// import path from 'node:path'
// import dirname from '../../../dirname.cjs'
import { hasValidSirId, removeSirIdFromSession, getThumbnailsBySirId, markSirIdAsSubmitted, getInvalidSirIdRedirectUrl } from '../../utils/upload-session-helpers.js'

const handlers = {
  get: async (request, h) => {
    if (!(await hasValidSirId(request))) {
      const redirectUrl = getInvalidSirIdRedirectUrl(request, constants.routes)
      return h.redirect(redirectUrl)
    }

    const sirid = request.query.sirid
    const thumbnails = getThumbnailsBySirId(request)
    for (const thumbnail of thumbnails) {
      if (thumbnail.provenance?.blobPath) {
        try {
          const container = await getUploadContainerClient()
          await container.getBlockBlobClient(thumbnail.provenance.blobPath).deleteIfExists()
        } catch (err) {
          console.error('Unable to delete provenance input blob')
        }
      }
    }
    thumbnails.forEach((thumbnail) => {
      try {
        const localThumbnailDir = thumbnail.localThumbnailDir
        if (fs.existsSync(localThumbnailDir)) {
          fs.rmSync(localThumbnailDir, { recursive: true })
        }
      } catch (err) {
        console.error('Local thumbnail deletion failed', {
          dir: thumbnail.localThumbnailDir,
          sirid,
          err
        })
      }
    })
    markSirIdAsSubmitted(request, sirid)
    removeSirIdFromSession(request)
    await request.server.app.mediaUploadCache.drop(sirid)

    return h.view(constants.views.SUCCESS, { hideBackLink: true })
  }
}

export default [
  {
    method: 'GET',
    path: constants.routes.SUCCESS,
    handler: handlers.get,
    options: {
      auth: false
    }
  }
]
