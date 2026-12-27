# Getting photos onto an Aura frame

You have a folder full of photos on your PC and an [Aura](https://auraframes.com) frame on the shelf. How do you get from one to the other without going through your phone photo by photo? These are the ways I found, what speaks for and against each of them, and what GalleryAura makes of it.

As of December 2026. Aura may change any of this at any time, and this project has nothing to do with Aura.

## The short answer

| Way | Official | Good for | Bear in mind |
|---|---|---|---|
| [Web uploader](#1-the-web-uploader) | yes | many photos at once | you drag the files over yourself |
| [E-mail](#2-e-mail) | yes | a few photos, or relatives without the app | one photo per message |
| [Synced album](#3-a-synced-album) | yes | a frame that fills itself | your photos have to be in Google Photos or iCloud |
| [Direct connection](#4-the-direct-connection) | **no** | sending with one key, crop, captions, remote control | against the terms of use, may stop working |

If you just want your photos on the frame, take the first one. GalleryAura prepares the files for it, and all you do is drop them into the browser.

## 1. The web uploader

Aura has an [upload page](https://help.auraframes.com/hc/en-us/articles/360050878954) in the browser. It takes JPEG, PNG and TIFF up to 9.5 MB per file.

That is where it gets fiddly with a real collection: files that are too large, photos that lie on their side, formats that are not accepted.

**In GalleryAura:** select photos, right-click, *Photo frame > Prepare for the web uploader*. You get a folder of upright JPEG files that are small enough. Your originals are not changed. You open the upload page yourself, the app sends nothing.

## 2. E-mail

Every frame has its own address, and whoever is allowed to can [send photos to it](https://help.auraframes.com/hc/en-us/articles/4410731762839). Each message carries one photo.

**In GalleryAura:** right-click, *Photo frame > Prepare as email drafts*. This writes one draft per photo, with the picture attached and the address filled in. You open them in your mail program and press send. That is fine for five photos and tiresome for fifty.

In some countries Aura also accepts [photos by text message](https://help.auraframes.com/hc/en-us/articles/36558577656599).

## 3. A synced album

The Aura app can [follow an album](https://help.auraframes.com/hc/en-us/articles/360050180513) in Google Photos or iCloud. New photos in the album then appear on the frame by themselves.

**In GalleryAura:** nothing special is needed. Make a group, and *Copy to folder* puts its photos where your cloud program picks them up. How a folder becomes an album depends on that service.

## 4. The direct connection

The Aura app talks to a server on the internet, and a program can talk to it in the same way. Several people have worked out how, see [below](#others-who-worked-on-this). That allows what the official ways do not:

- send a photo with one key, already cropped to the frame,
- show it right now,
- see what is on the frame and hide single photos,
- show only one group, for example at Christmas, and bring the others back afterwards,
- change the interval, the brightness and the sleeping hours.

![Cropping a photo to the shape of the frame](images/crop.webp)

**You should know this before you use it:**

- Aura has not approved it. The [terms of use](https://auraframes.com/terms-of-service) forbid automated access without consent and reverse engineering. Aura could suspend your account.
- It can break any day, without notice.
- Photos you send are on Aura's servers, where anyone who has the exact link can open them.

That is why it is switched off. You turn it on under *Settings > Photo frames*, and you are told the same things again before you sign in. The password is not stored, only the access token, encrypted by Windows.

**Just curious?** The demo mode has two made-up frames, does everything described here and sends nothing.

### How it works inside

For those who want to build something similar:

1. **Prepare.** The photo is turned upright, cropped, converted to sRGB and saved as a JPEG below the size limit. If it is still too large, the quality goes down step by step (`src/aura/image-prep.ts`).
2. **Queue.** Every photo is written to a queue in the database first. If the connection drops or the PC is switched off, sending goes on later (`src/aura/worker.ts`).
3. **Remember.** A fingerprint of the picture is kept for every photo on the frame. So nothing is sent twice, and the gallery can show which photos are already there, even after you rename or move them (`src/aura/store.ts`).
4. **Hiding is not removing.** A hidden photo stays with the frame and can come back with one click. *Take off the frame* and the bin in the frame view remove it there. The file on your PC is never touched either way, so you can always send it again.

The part that talks to Aura is a single file, `src/aura/client.ts`. The demo (`src/aura/demo.ts`) offers the same functions. If you own a different frame, a third file with these functions is the place to start.

## What I would wish for

An official interface with a key you can create yourself: list my frames, add a photo, hide a photo. That would be enough, and every way around it would be unnecessary.

## Frames without a cloud

Some frames simply read a USB stick or an SD card. For those there is the example extension that saves the selected photos in the right size. See [Write an extension](extensions.md).

## Others who worked on this

- [zmanowar/auraframes](https://github.com/zmanowar/auraframes) (Python)
- [bp1222/auraframes-api](https://github.com/bp1222/auraframes-api)
- [louiekotler/aura-frame-uploader](https://github.com/louiekotler/aura-frame-uploader)
- [SparrowSX/ha-aura-frames](https://github.com/SparrowSX/ha-aura-frames) (Home Assistant)
- [zackwag/auraframes-swift](https://github.com/zackwag/auraframes-swift) (Swift)
- [meub/aura-frame-downloader](https://github.com/meub/aura-frame-downloader) (downloads your photos from the frame)
