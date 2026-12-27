# Camera Capture and Photo Stations

Camera capture takes the photo with the browser's camera instead of uploading a file. A photo station saves the corners, paper size and capture area of one camera and sheet setup, so later photos from that setup reuse them. Both are off by default. Set `PHOTO_STATIONS=true` to turn them on:

```bash
docker run -p 3000:3000 -v ./data:/app/storage -e PHOTO_STATIONS=true ghcr.io/tracefinity/tracefinity
```

With the Helm chart, set `env.PHOTO_STATIONS` to `true`.

Browsers allow camera access only over HTTPS or on localhost, so a phone that opens Tracefinity at a plain `http://` address on the local network cannot use its camera. It can still upload files.

## Taking a photo

The dashboard shows **Take photo** beside **Upload file**. **Take photo** opens the capture page and starts the camera.

- **Set area** draws a capture area on the preview. Photos taken or uploaded from this page are cropped to it until **Full frame** removes it.
- **Capture** uploads the current frame and opens the Corners step. **Upload file** does the same with a photo from disk.
- A camera frame has no EXIF data, so the [camera distance check](uploading-photos.md#photo-warnings) is skipped. Keep the camera 60 cm or more above the sheet.

## Saving a station

On the Corners step, set the corners and paper size, tick **Save Station**, name it and press **Continue**. The station keeps the corners, paper size, capture area and a copy of the photo, which is deleted with the station.

## Reusing a station

A station applies only to photos whose width and height are within 2% of its photo's.

- On the capture page, pick it under **Photo Station**. Each capture then opens at Corners with the station's corners and paper size, cropped to the station's capture area, which cannot be edited while the station is selected.
- On the Corners step, pick it under **Photo Station**. Stations that do not fit the photo are listed as **Not matched** and cannot be picked.

Either way, a warning shows when the photo or the sheet detected in it differs from the station's. Moving a corner, changing the paper size or pressing **Redetect Corners** stops the station applying to the photo; tick **Save Station** to keep the new setup as another station.

## Repeated captures

**Save and New** on the Save step saves the selected tools and returns to the capture page, keeping the station that applies to the photo.

When Save and New keeps a station, the capture page also offers **Skip to Save**, which captures, corrects and traces in one go, then opens Save with every traced tool selected. It uses the tracer this browser last picked or used, and is not offered before there is one or when that tracer needs an API key typed in. The sheet in each capture is checked against the station first: if the photo size, the sheet's position or its size differs, as when the camera moves or zooms, or no sheet is found, the capture opens at Corners with a warning instead. Skip to Save never shows the corners, and they cannot be reviewed afterwards ([#274](https://github.com/tracefinity/tracefinity/issues/274)).

## Managing stations

Saved stations are listed under **Stations** on the dashboard, where each can be renamed, deleted, or have its corners and paper size edited.
