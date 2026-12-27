// Puts the selected photos on a USB stick or SD card, sized for a frame
// that reads files instead of talking to a cloud. Change size and name as you like.
export default {
  name: 'Copy for USB frame (1280 × 800)',

  async run({ photos, pickFolder, sharp }) {
    const folder = await pickFolder('Where is the USB stick?');
    if (!folder) return;

    for (const [index, photo] of photos.entries()) {
      const number = String(index + 1).padStart(3, '0');
      await sharp(photo.path)
        .rotate() // upright, as the camera meant it
        .resize(1280, 800, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toFile(`${folder}/${number}-${photo.id}.jpg`);
    }
    return `${photos.length} photos copied`;
  }
};
