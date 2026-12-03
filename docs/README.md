# SR&C Field Pilot

## Demo sign-ins

- Staff ID: `PILOT01` · PIN: `2468`
- Admin ID: `ADMIN01` · PIN: `8642`

## Try it on a phone or computer

1. Host this folder at an HTTPS address. A downloaded HTML file or plain HTTP address will not enable live camera access or offline installation.
2. Open the HTTPS address in a browser while online. On a phone, install SR&C Field from the browser menu and open the installed app once.
3. Sign in and open New field update. **Take photo** opens a live camera preview on the device. **Choose a photo** opens the device's photo library or file picker. Allow camera access when the browser asks.
4. Capture or choose a photo, then save the update. The photo is resized and stored with the record on that device.
5. Turn on airplane mode and reopen the installed app on a phone. Create and save a test update. Turn airplane mode off; the saved record and photo should remain in Records.

## What works in this pilot

- Installable PWA app shell, cached for offline reopening after first online launch.
- Offline field entries, notes, checklist progress, and questions; questions synchronize to the website admin when online.
- Staff can add, rename, or remove up to 12 daily agenda tasks. Checklist edits and completion progress save on that phone, including offline.
- Live camera capture and photo selection on phones and computers with a camera and a compatible browser, with local photo previews and remove controls.
- Photos are resized before saving to reduce phone storage use.
- Records and photos use IndexedDB. Browser storage fallback is provided for preview environments.
- Staff ID and date are added automatically. The project guide can prefill the field form.

## Not connected yet

Field entries and questions synchronize to the SR&C server when the phone is online. Questions are shared in the website admin inbox; staff answers return to the field app on its next sync. Photos upload to private S3 when configured and are available to admins as temporary previews. The pilot sign-in is still browser-only and should not be treated as production staff authentication.

The PINs are demonstration credentials in front-end code and are not secure.
