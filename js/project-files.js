const DATABASE_NAME = 'miu-road-view';
const DATABASE_VERSION = 1;
const STORE_NAME = 'projects';
const PROJECT_FORMAT = 'miu-road-view-project';
const PROJECT_VERSION = 1;
const FILE_FIELDS = new Set([
  'fileLandXML',
  'fileTerrain',
  'fileAlign',
  'fileProfile',
  'fileCorridor',
  'fileModel'
]);
const TEXT_FILE_EXTENSIONS = /\.(?:xml|landxml|csv|txt|dxf|json|gltf)$/i;

function openDatabase() {
  if (!('indexedDB' in window)) {
    return Promise.reject(new Error('Este navegador no permite guardar proyectos recientes.'));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('No se pudo abrir el almacenamiento de proyectos.'));
  });
}

export async function saveRecentProject(project) {
  if (!project?.id || !project.name || !Array.isArray(project.files)) {
    throw new Error('El proyecto no tiene un nombre, identificador o lista de archivos válidos.');
  }

  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    store.put(project);
    const listRequest = store.getAll();
    listRequest.onsuccess = () => {
      const projects = listRequest.result.sort((a, b) => b.updatedAt - a.updatedAt);
      projects.slice(12).forEach(item => store.delete(item.id));
    };
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('No se pudo guardar el proyecto reciente.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Se canceló el guardado del proyecto reciente.'));
    };
  });
}

export async function listRecentProjects() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).getAll();
    request.onsuccess = () => {
      const projects = request.result
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }));
      database.close();
      resolve(projects);
    };
    request.onerror = () => {
      database.close();
      reject(request.error || new Error('No se pudieron leer los proyectos recientes.'));
    };
  });
}

export async function getRecentProject(id) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(id);
    request.onsuccess = () => {
      database.close();
      if (!request.result) {
        reject(new Error('El proyecto reciente ya no está disponible en este navegador.'));
        return;
      }
      resolve(request.result);
    };
    request.onerror = () => {
      database.close();
      reject(request.error || new Error('No se pudo abrir el proyecto reciente.'));
    };
  });
}

function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  let binary;
  try {
    binary = atob(value);
  } catch {
    throw new Error('El proyecto contiene un archivo binario dañado.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export async function exportProjectDocument(project) {
  const files = [];
  for (const entry of project.files) {
    if (!FILE_FIELDS.has(entry.key) || !(entry.file instanceof Blob)) {
      throw new Error('El proyecto contiene un archivo de origen no válido.');
    }
    if (entry.key === 'fileModel' && /\.gltf$/i.test(entry.file.name)) {
      throw new Error('Para incluir un modelo 3D en el proyecto, conviértelo a GLB; GLTF puede depender de archivos externos.');
    }
    const isText = TEXT_FILE_EXTENSIONS.test(entry.file.name);
    files.push({
      key: entry.key,
      name: entry.file.name,
      type: entry.file.type || '',
      lastModified: entry.file.lastModified || 0,
      encoding: isText ? 'text' : 'base64',
      data: isText
        ? await entry.file.text()
        : bytesToBase64(await entry.file.arrayBuffer())
    });
  }

  const document = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: project.name,
    savedAt: new Date().toISOString(),
    settings: project.settings || {},
    files
  };
  return new Blob([JSON.stringify(document)], { type: 'application/json' });
}

export async function importProjectDocument(file) {
  let document;
  try {
    document = JSON.parse(await file.text());
  } catch {
    throw new Error('El archivo no contiene un proyecto MIU válido.');
  }
  if (document?.format !== PROJECT_FORMAT || document.version !== PROJECT_VERSION) {
    throw new Error('Formato de proyecto no reconocido o versión incompatible.');
  }
  if (!Array.isArray(document.files) || document.files.length === 0 || document.files.length > FILE_FIELDS.size) {
    throw new Error('La lista de archivos del proyecto no es válida.');
  }

  const seenFields = new Set();
  const files = [];
  for (const entry of document.files) {
    if (
      !entry ||
      !FILE_FIELDS.has(entry.key) ||
      seenFields.has(entry.key) ||
      typeof entry.name !== 'string' ||
      typeof entry.data !== 'string' ||
      !['text', 'base64'].includes(entry.encoding)
    ) {
      throw new Error('El proyecto contiene una referencia de archivo inválida.');
    }
    seenFields.add(entry.key);
    const contents = entry.encoding === 'text' ? entry.data : base64ToBytes(entry.data);
    const importedFile = new File([contents], entry.name, {
      type: typeof entry.type === 'string' ? entry.type : '',
      lastModified: Number.isFinite(entry.lastModified) ? entry.lastModified : Date.now()
    });
    files.push({ key: entry.key, file: importedFile });
  }

  return {
    name: typeof document.name === 'string' && document.name.trim()
      ? document.name.trim()
      : file.name.replace(/\.miu\.json$/i, ''),
    files,
    settings: document.settings && typeof document.settings === 'object' && !Array.isArray(document.settings)
      ? document.settings
      : {}
  };
}

export function projectFilesToMap(files) {
  return Object.fromEntries(files.map(({ key, file }) => [key, file]));
}
