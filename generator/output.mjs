import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function outputFiles(files, write) {
  const checkedFiles = [];

  for (const file of files) {
    let existingContent;

    try {
      existingContent = await readFile(file.path, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }

    let status;

    if (existingContent === file.content) {
      status = 'same';
    } else if (typeof file.originalContent === 'string') {
      status = existingContent === file.originalContent ? 'update' : 'conflict';
    } else {
      status = existingContent === undefined ? 'new' : 'conflict';
    }

    checkedFiles.push({ ...file, status });
  }

  for (const file of checkedFiles) {
    console.log(`${file.status}: ${file.path}`);

    if (!write && file.status === 'new') {
      console.log(file.content);
    }

    if (!write && file.status === 'update') {
      console.log('Планируемое изменение:');
      console.log(file.preview ?? file.content);
    }
  }

  if (!write) {
    console.log('Предварительный просмотр. Для записи добавь --write.');
    return;
  }

  const conflicts = checkedFiles.filter((file) => file.status === 'conflict');

  if (conflicts.length > 0) {
    throw new Error(
      'Некоторые файлы уже существуют и отличаются. Запись отменена.',
    );
  }

  for (const file of checkedFiles) {
    if (file.status === 'same') {
      continue;
    }

    if (file.status === 'update') {
      const currentContent = await readFile(file.path, 'utf8');

      if (currentContent !== file.originalContent) {
        throw new Error(`Файл изменился после подготовки обновления: ${file.path}`);
      }

      await writeFile(file.path, file.content, {
        encoding: 'utf8',
        flag: 'w',
      });

      console.log(`Обновлён файл: ${file.path}`);
      continue;
    }

    await mkdir(dirname(file.path), { recursive: true });

    await writeFile(file.path, file.content, {
      encoding: 'utf8',
      flag: 'wx',
    });

    console.log(`Создан файл: ${file.path}`);
  }
}
