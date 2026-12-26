const formats = {
  photo: {
    extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'],
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'],
  },
  video: {
    extensions: ['mov', 'mp4'],
    types: ['video/quicktime', 'video/mp4'],
  },
};

export type MediaKind = keyof typeof formats;

export const acceptedFiles = Object.values(formats).flatMap(({ extensions, types }) =>
  [...extensions.map((extension) => '.' + extension), ...types],
).join(',');

export function detectMediaKind(mime: string, name = ''): MediaKind | undefined {
  const extension = name.split('.').at(-1)?.toLowerCase();
  for (const kind of ['photo', 'video'] as const) {
    if (formats[kind].types.includes(mime) || (extension && formats[kind].extensions.includes(extension))) {
      return kind;
    }
  }
}
