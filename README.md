# SIR Media Upload

Media upload web app for Smart Incident Reporting

## Content Safety image URLs

On Send photos, image moderation sends `image.blobUrl` through the existing AI
APIM endpoint. It uses the plain blob URL, not a SAS-signed URL. The Content
Safety backend resource must have a system-assigned managed identity with
Storage Blob Data Contributor or Owner access to the upload storage resource,
and storage networking must allow access. These permissions belong to the
Content Safety resource behind APIM, not the local application.

See Microsoft's [image moderation setup](https://learn.microsoft.com/en-us/azure/ai-services/content-safety/quickstart-image).
The managed-identity flow still needs live verification in the target environment.

## License

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

>Contains public sector information licensed under the Open Government Licence v3.0.

### About the license

The Open Government Licence (OGL) v3.0 was developed by the The National Archives to enable information providers in the public sector to license the use and re-use of their information under a common open licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.