import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { FileStore } from '@tus/file-store';
import { ERRORS } from '@tus/server';
import type { Upload } from '@tus/server';
import { fileTypeFromBuffer } from 'file-type';

class ResumableFileStore extends FileStore {
  override async create(upload: Upload) {
    // The tus server serializes create and write operations for each ID.
    try {
      return await this.getUpload(upload.id);
    } catch (error) {
      if (error !== ERRORS.FILE_NOT_FOUND && error !== ERRORS.FILE_NO_LONGER_EXISTS) throw error;
      return super.create(upload);
    }
  }
}

export function originalFiles(directory: string) {
  const uploadDirectory = join(directory, 'uploads');
  return {
    originalPath: (id: string) => join(uploadDirectory, id),
    async readFormat(id: string) {
      const file = await open(join(uploadDirectory, id), 'r');
      try {
        const prefix = Buffer.alloc(64 * 1024);
        const { bytesRead } = await file.read(prefix, 0, prefix.length, 0);
        const format = await fileTypeFromBuffer(prefix.subarray(0, bytesRead)).catch(() => undefined);
        return format?.mime;
      } finally {
        await file.close();
      }
    },
  };
}

export function createLocalStorage(directory: string) {
  return {
    ...originalFiles(directory),
    uploads: new ResumableFileStore({ directory: join(directory, 'uploads') }),
  };
}

export type LocalStorage = ReturnType<typeof createLocalStorage>;
