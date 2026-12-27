# GalleryAura (unofficial)

*[Deutsche Fassung](README.de.md)*

**A photo gallery for Windows that works on the folders you already have.** Sort photos with a key press, let slideshows float above your other windows, look through everything on your phone at home, and get your favourites onto a digital photo frame.

Your photos stay where they are. No import, no account, no cloud.

GalleryAura is an unofficial private project. It is not made, approved or supported by Aura, the maker of the frames.

**[Download for Windows](../../releases/latest)** · [Write an extension](docs/extensions.md) · [Getting photos onto an Aura frame](docs/aura.md)

![The gallery with groups on the left, photos in the middle and three photos selected](docs/images/gallery.webp)

## Why I built it

This started as my own private tool: manage my photos, sort them, show them, and look at them on the phone at home. Then I wanted the same photos on a digital frame from Aura, straight from my gallery. That turned out to be the interesting part, so I wrote down what I found and made the rest usable for others too.

## What you can do with it

### Sort without touching the mouse

Give a group a number. From then on, `Ctrl+1` puts the selected photos into it, and pressing it again takes them out. `Alt+1` moves the files themselves into a folder you picked. A photo can be in several groups without being copied, and *Unsorted* always shows what is left to do.

### Slideshows that stay on top

Press `P` and the photos you are looking at run in a small window above your browser, your game or your spreadsheet. Open as many as you like. Each one remembers its place, and after a restart you can bring them all back.

![A slideshow window floating above other photos](docs/images/slideshow.webp)

### Look through your photos on the phone

Switch on phone access, scan the QR code, done. There is no app to install. The phone can look but not change anything, and everything stays in your home network.

![Three phone screens: folders, all photos and a single photo](docs/images/phone.webp)

### Fill a digital photo frame

Crop a photo to the shape of the frame, add a caption, send it. You see what is on the frame, what is hidden, and which of those photos are on your PC. The demo with two sample frames lets you try all of it without owning one.

Aura has no official interface for programs like this. What works, what is allowed and what I would recommend is written down in [Getting photos onto an Aura frame](docs/aura.md).

![The frame view with the current photo, controls and all photos on the frame](docs/images/frame.webp)

### Try things without fear

- Files are protected from the start. Moving, renaming and deleting only work after you unlock them.
- Deleted files go to the Windows recycle bin, never straight into nothing.
- `Ctrl+Z` takes back a move or a rename.
- If two files have the same name, you see both next to each other and decide.
- Groups and favourites are backed up automatically.

There is more: comparing up to four photos side by side, finding duplicates and near duplicates, tabs, light and dark, English and German. All keys are listed under *Settings > Shortcuts*.

## Install

You need Windows 10 or 11 (64-bit). You do not need administrator rights.

1. [Download](../../releases/latest) `GalleryAura-Setup.exe`.
2. Double-click it. Windows may say *"Windows protected your PC"*, because I have not bought a signing certificate. Choose *More info*, then *Run anyway*. The checksums are on the download page if you want to compare.
3. Pick your photo folder. That is it.

The first start can take half a minute while your virus scanner has a look.

**Would rather not install anything?** `GalleryAura-Portable.exe` is one file that you simply start, even from a USB stick. It still keeps its database in your Windows profile (`%APPDATA%\GalleryAura`), not on the stick.

**Moving to another PC?** Install it there, copy your photos and add the folder. Then bring your groups and favourites along: *Settings > General > Back up now* on the old PC, *Import backup* on the new one. Photos are recognised by their path, so they should be in the same place, for example `D:\Photos` on both.

**Removing it** works like with any other program, under *Windows Settings > Apps*. Your photos are not touched.

## Add your own ideas

An extension is one small file in a folder. Whatever it does becomes an entry in the right-click menu, for one photo or for a hundred. This one is complete:

```js
// black-and-white.mjs
export default {
  name: 'Black and white copy',

  async run({ photos, sharp }) {
    for (const photo of photos) {
      await sharp(photo.path).rotate().grayscale().toFile(photo.path.replace(/\.\w+$/, ' bw.jpg'));
    }
    return `${photos.length} copies made`;
  }
};
```

1. *Settings > Extensions > Open folder*
2. Put the file in there.
3. Right-click a photo.

No build step, no restart. Save the file again and the change counts right away. [The guide](docs/extensions.md) shows everything an extension gets, from resizing photos to changing groups.

![The right-click menu with an extension](docs/images/extension.webp)

## Good to know

- It reads JPG, PNG, WebP, GIF and BMP. HEIC, camera RAW and videos are not supported yet.
- It is a beta. The main functions are covered by automated tests on Windows 11. Network drives, very large collections and different phones have not been tried out yet.
- Phone access needs the PC to be switched on and in the same Wi-Fi. Windows may ask once whether to allow it through the firewall; choose *private networks* only. The connection is not encrypted, so use it at home and not in a café.
- The app does not report anything home. It only goes online if you connect an Aura account yourself.
- The landscapes in the screenshots are generated, so nobody's holiday photos end up here.

## Build it yourself

With [Node.js](https://nodejs.org) 24 or newer:

```sh
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm run check` | checks the types |
| `npm test` | tests the core, the frame part and the phone server |
| `npm run build && npm run e2e` | clicks through the real app |
| `npm run package` | builds the two download files into `dist` |

It is made with Electron, Svelte and TypeScript, and keeps its data in SQLite.

| Folder | What is inside |
|---|---|
| `src/core` | folders, groups, moving files, duplicates, backup |
| `src/aura` | everything about the frame |
| `src/mobile` | the pages for the phone |
| `src/main` | windows, dialogs, extensions |
| `src/renderer` | what you see |

`src/shared/api.ts` lists every function the interface can call. If you are looking for a place to start, start there.

## Licence

[MIT](LICENSE). Use it, change it, pass it on.

This is a private project. It is not connected to Aura Home, Inc.; "Aura" is their brand and is only used here to say which frames are meant.
