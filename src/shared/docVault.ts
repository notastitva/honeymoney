export interface VaultDocument {
  id: string;
  name: string;
  category: 'boarding_pass' | 'permit' | 'hotel' | 'id_proof' | 'other';
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  addedAt: number;
}

export interface VaultSummary {
  id: string;
  name: string;
  category: VaultDocument['category'];
  mimeType: string;
  sizeBytes: number;
  addedAt: number;
}

const DB_NAME = 'honeymoon_doc_vault_v1';
const DB_VERSION = 1;
const STORE_NAME = 'documents';
export const MAX_VAULT_FILE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_VAULT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export function validateVaultInput(meta: { name: string; mimeType: string; sizeBytes: number }): string | null {
  if (!meta.name.trim()) return 'Document name is required.';
  if (!ALLOWED_VAULT_MIME_TYPES.has(meta.mimeType.toLowerCase())) {
    return 'Supported formats: JPG, PNG, WebP, or PDF.';
  }
  if (!Number.isFinite(meta.sizeBytes) || meta.sizeBytes <= 0) {
    return 'Document appears to be empty.';
  }
  if (meta.sizeBytes > MAX_VAULT_FILE_BYTES) {
    return 'File is larger than 5 MB. Compress it or upload a screenshot for offline storage.';
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline document storage (IndexedDB) is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open offline document vault.'));
  });
}

export async function saveVaultDocument(doc: VaultDocument): Promise<void> {
  const err = validateVaultInput(doc);
  if (err) throw new Error(err);
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(doc);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to save document locally.'));
    };
  });
}

export async function listVaultDocuments(): Promise<VaultDocument[]> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      db.close();
      const rows = Array.isArray(req.result) ? (req.result as VaultDocument[]) : [];
      rows.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Failed to read offline documents.'));
    };
  });
}

export async function getVaultDocument(id: string): Promise<VaultDocument | null> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as VaultDocument) || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Failed to load document.'));
    };
  });
}

export async function deleteVaultDocument(id: string): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to delete document.'));
    };
  });
}
