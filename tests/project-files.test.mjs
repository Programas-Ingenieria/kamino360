import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exportProjectDocument,
  importProjectDocument,
  projectFilesToMap
} from '../js/project-files.js';

test('round-trips multiple files assigned to the same category', async () => {
  const projectFile = await exportProjectDocument({
    name: 'Proyecto con varios corredores',
    files: [
      { key: 'fileCorridor', file: new File(['corredor A'], 'tramo-a.xml') },
      { key: 'fileCorridor', file: new File(['corredor B'], 'tramo-b.xml') },
      { key: 'filePoints', file: new File(['1,2,3,4,5'], 'levantamiento.csv') },
      { key: 'fileModel', file: new File(['modelo'], 'vehiculo.glb') }
    ]
  });
  const imported = await importProjectDocument(new File(
    [await projectFile.text()],
    'proyecto.miu.json',
    { type: 'application/json' }
  ));
  const filesByCategory = projectFilesToMap(imported.files);

  assert.deepEqual(
    filesByCategory.fileCorridor.map(file => file.name),
    ['tramo-a.xml', 'tramo-b.xml']
  );
  assert.equal(await filesByCategory.fileCorridor[1].text(), 'corredor B');
  assert.deepEqual(filesByCategory.filePoints.map(file => file.name), ['levantamiento.csv']);
  assert.equal(await filesByCategory.filePoints[0].text(), '1,2,3,4,5');
  assert.deepEqual(filesByCategory.fileModel.map(file => file.name), ['vehiculo.glb']);
});
