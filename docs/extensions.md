# Write an extension

An extension is one JavaScript file ending in `.mjs`. It appears under *Extensions* in the right-click menu of a photo and works on that photo, or on everything you have selected.

## The first one in two minutes

1. Open *Settings > Extensions* and choose *Open folder*.
2. Create a file there, for example `hello.mjs`:

   ```js
   export default {
     name: 'Say hello',
     run: ({ photos }) => `Hello from ${photos[0].filename}`
   };
   ```

3. Go back to GalleryAura and right-click a photo: *Extensions > Say hello*.

If you change the file, the change counts as soon as you switch back to the window. *Add example* in the same place gives you a working file to play with: it copies photos to a USB stick for frames that read files.

## What `run` gets

| Name | What it is |
|---|---|
| `photos` | The chosen photos. The most useful fields are `path`, `filename`, `folder_path`, `width`, `height`, `size_bytes`, `is_favorite` and `id`. |
| `pickFolder(title)` | Asks for a folder. Returns its path, or `null` if you cancel. |
| `sharp` | The [sharp](https://sharp.pixelplumbing.com) image library: resize, crop, rotate, convert, add text. |
| `api` | Everything the app itself can do. The full list is in [`src/shared/api.ts`](../src/shared/api.ts). |

`run` may be `async`. If it returns a text, that text is shown when the work is done. If something goes wrong, the message is shown and the details end up in `app.log`.

It is ordinary Node.js, so `import { copyFile } from 'node:fs/promises'` works as well.

## Three ideas to copy

**Put all portrait photos of a selection into a group**

```js
export default {
  name: 'Portrait photos into a group',

  async run({ photos, api }) {
    const portrait = photos.filter((p) => p.height > p.width);
    const groups = await api.groups.list();
    const group = groups.find((g) => g.name === 'Portrait') ?? (await api.groups.create({ name: 'Portrait' }));
    await api.groups.assign(group.id, portrait.map((p) => p.id), 'add');
    return `${portrait.length} photos added`;
  }
};
```

**Small copies for sending**

```js
export default {
  name: 'Small copies for sending',

  async run({ photos, pickFolder, sharp }) {
    const folder = await pickFolder('Where should the copies go?');
    if (!folder) return;
    for (const photo of photos) {
      const name = photo.filename.replace(/\.\w+$/, '.jpg');
      await sharp(photo.path).rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toFile(`${folder}/${name}`);
    }
    return `${photos.length} copies saved`;
  }
};
```

**Show new files straight away**

If your extension writes files into a library folder, tell the app to read that folder again:

```js
await api.scan.startFolder(photos[0].folder_path);
```

## Please note

An extension runs with your rights and can read, change and delete files, even while *Protected* is switched on. The recycle bin and `Ctrl+Z` only cover what goes through `api.files`. So only use files you wrote yourself or have read and understood.

## Going further

If you want a new page or button and not just a menu entry, you change the app itself:

1. Write the function where it belongs: `src/core` for photos and files, `src/aura` for frames, `src/mobile` for the phone.
2. Add one line to `src/shared/api.ts`. The type checker then tells you what is missing, and the interface can call it.
3. Use it in `src/renderer`. All menu entries are in `lib/menus.ts`, all keys in `lib/keys.ts`.

Then `npm run check`, `npm test`, and `npm run build && npm run e2e` tell you whether everything still works.
