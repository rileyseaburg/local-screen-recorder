const DB_NAME = 'spotless-capture';
let database;

function open() {
  if (!database)
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('recordings', { keyPath: 'id' });
        const chunks = request.result.createObjectStore('chunks', {
          keyPath: ['recordingId', 'index'],
        });
        chunks.createIndex('recordingId', 'recordingId');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  return database;
}

async function transact(stores, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    tx.oncomplete = () => resolve(result?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Local storage transaction aborted.'));
    result = work(tx);
  });
}

export const saveRecording = (recording) =>
  transact(['recordings'], 'readwrite', (tx) => tx.objectStore('recordings').put(recording));
export const listRecordings = () =>
  transact(['recordings'], 'readonly', (tx) => tx.objectStore('recordings').getAll());
export const saveChunk = (recordingId, index, blob) =>
  transact(['chunks'], 'readwrite', (tx) =>
    tx.objectStore('chunks').put({ recordingId, index, blob }),
  );

export async function recordingBlob(recording) {
  const chunks = await transact(['chunks'], 'readonly', (tx) =>
    tx.objectStore('chunks').index('recordingId').getAll(recording.id),
  );
  return new Blob(
    chunks.map((chunk) => chunk.blob),
    { type: recording.mimeType || 'video/webm' },
  );
}

// Publish only a fully encoded derivative; never expose partially written output.
export function publishRedacted(originalId, derivative) {
  return transact(['recordings'], 'readwrite', (tx) => {
    const store = tx.objectStore('recordings');
    const original = store.get(originalId);
    original.onsuccess = () => {
      if (!original.result) {
        tx.abort();
        return;
      }
      store.put({ ...original.result, supersededBy: derivative.id });
      store.put({ ...derivative, state: 'ready', reviewed: false });
    };
  });
}

export function deleteRecording(id) {
  return transact(['recordings', 'chunks'], 'readwrite', (tx) => {
    tx.objectStore('recordings').delete(id);
    tx.objectStore('chunks').delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
  });
}
