'use strict';

(function installDocumentIntelligenceStorage(root) {
  const BUILD = root.PDF_STUDIO_BUILD || {};
  const FORMAT = BUILD.portableIndexFormat || 'PDFStudioDocumentIntelligenceIndex';
  const FORMAT_VERSION = Number(BUILD.portableIndexFormatVersion || 1);
  const INTEL_SCHEMA = BUILD.documentIntelligenceSchema || 'm1.2';
  const KEY_PREFIX = 'doc-intel-';
  const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const DRIVE_MARKER_KEY = 'pdfStudioDocumentIntelligenceIndex';
  const DRIVE_FOLDER_MARKER_KEY = 'pdfStudioDocumentIntelligenceFolder';
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const portableSizes = new Map();
  const driveBackups = new Map();

  class PortableIndexError extends Error {
    constructor(message, code = 'INVALID_INDEX') {
      super(message);
      this.name = 'PortableIndexError';
      this.code = code;
    }
  }

  function utf8Bytes(value) {
    return encoder.encode(String(value));
  }

  function logicalSize(record) {
    if (record == null) return 0;
    return utf8Bytes(JSON.stringify(record)).byteLength;
  }

  function formatBytes(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  async function sha256Hex(bytes) {
    const subtle = root.crypto?.subtle;
    if (!subtle?.digest) throw new PortableIndexError('SHA-256 is unavailable in this browser.', 'CRYPTO_UNAVAILABLE');
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const input = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
    const digest = await subtle.digest('SHA-256', input);
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function validateFingerprint(value) {
    return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
  }

  function assertPortablePayloadSafety(value, seen = new WeakSet()) {
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);
    const forbidden = new Set(['pdfbytes', 'originalpdfbytes', 'renderedpageimage', 'pageimagebytes', 'documentchat', 'chathistory', 'annotations', 'markups', 'apikey', 'geminikey', 'openaikey', 'accesstoken', 'refreshtoken']);
    for (const [key, child] of Object.entries(value)) {
      if (forbidden.has(String(key).replace(/[^a-z0-9]/gi, '').toLowerCase())) {
        throw new PortableIndexError(`Portable indexes cannot contain ${key}.`, 'UNSAFE_PAYLOAD');
      }
      assertPortablePayloadSafety(child, seen);
    }
  }

  function validateIntelRecord(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new PortableIndexError('The package does not contain a Document Intelligence record.', 'INVALID_PAYLOAD');
    }
    if (record.schemaVersion !== INTEL_SCHEMA) {
      throw new PortableIndexError(`Document Intelligence schema ${record.schemaVersion || 'unknown'} is not supported by this build.`, 'SCHEMA_MISMATCH');
    }
    if (!validateFingerprint(record.fingerprint)) {
      throw new PortableIndexError('The Document Intelligence fingerprint is missing or invalid.', 'INVALID_FINGERPRINT');
    }
    if (!Number.isInteger(record.pageCount) || record.pageCount < 0) {
      throw new PortableIndexError('The Document Intelligence page count is invalid.', 'INVALID_METADATA');
    }
    if (!Array.isArray(record.pages) || !Array.isArray(record.chunks) || !Array.isArray(record.sections)) {
      throw new PortableIndexError('The Document Intelligence payload is incomplete.', 'INVALID_PAYLOAD');
    }
    assertPortablePayloadSafety(record);
    return record;
  }

  function clonePortableRecord(record) {
    return JSON.parse(JSON.stringify(record));
  }

  function normalizePortableRecord(record) {
    const snapshot = clonePortableRecord(record);
    if (String(snapshot.status || '').toLowerCase() === 'processing') {
      const completed = completedPageCount(snapshot);
      snapshot.status = 'paused';
      snapshot.statusText = completed > 0
        ? `Paused (${completed}/${Math.max(completed, Number(snapshot.pageCount || 0))} pages) · portable snapshot`
        : 'Paused · portable snapshot';
    }
    return snapshot;
  }

  function normalizeFailedMutationRecord(record) {
    if (!record) return null;
    const recovered = clonePortableRecord(record);
    if (String(recovered.status || '').toLowerCase() === 'processing') {
      const completed = completedPageCount(recovered);
      recovered.status = 'paused';
      recovered.statusText = completed > 0
        ? `Paused (${completed}/${Math.max(completed, Number(recovered.pageCount || 0))} pages) · resumable after storage recovery`
        : 'Paused · resumable after storage recovery';
    }
    return recovered;
  }

  async function transformBytes(bytes, StreamType, format) {
    const stream = new Blob([bytes]).stream().pipeThrough(new StreamType(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function createPortablePackage(record, options = {}) {
    validateIntelRecord(record);
    const portableRecord = normalizePortableRecord(record);
    const payloadJson = JSON.stringify(portableRecord);
    const payloadBytes = utf8Bytes(payloadJson);
    const checksum = await sha256Hex(payloadBytes);
    const wantsCompression = options.compress !== false;
    const Compression = options.CompressionStreamImpl === undefined ? root.CompressionStream : options.CompressionStreamImpl;
    const compressed = Boolean(wantsCompression && typeof Compression === 'function');
    const envelope = {
      format: FORMAT,
      formatVersion: FORMAT_VERSION,
      encoding: compressed ? 'gzip' : 'identity',
      exportedByVersion: BUILD.packageVersion || '3.0.0-m3.23',
      exportedAt: new Date().toISOString(),
      schemaVersion: portableRecord.schemaVersion,
      fingerprint: portableRecord.fingerprint,
      documentTitle: portableRecord.documentTitle || '',
      pageCount: portableRecord.pageCount,
      sourceMetadata: portableRecord.sourceMetadata || null,
      payloadChecksum: { algorithm: 'SHA-256', value: checksum },
      payload: portableRecord
    };
    const envelopeBytes = utf8Bytes(JSON.stringify(envelope));
    const bytes = compressed ? await transformBytes(envelopeBytes, Compression, 'gzip') : envelopeBytes;
    portableSizes.set(portableRecord.fingerprint, bytes.byteLength);
    return {
      bytes,
      blob: new Blob([bytes], { type: 'application/vnd.pdfstudio.pdfindex' }),
      compressed,
      compression: compressed ? 'gzip' : 'identity',
      checksum,
      envelope
    };
  }

  async function inputBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof input === 'string') return utf8Bytes(input);
    if (input?.arrayBuffer) return new Uint8Array(await input.arrayBuffer());
    throw new PortableIndexError('The selected .pdfindex file could not be read.', 'READ_FAILED');
  }

  async function decodePortablePackage(input, options = {}) {
    let bytes = await inputBytes(input);
    const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (isGzip) {
      const Decompression = options.DecompressionStreamImpl === undefined ? root.DecompressionStream : options.DecompressionStreamImpl;
      if (typeof Decompression !== 'function') {
        throw new PortableIndexError('This browser cannot decompress this .pdfindex backup.', 'DECOMPRESSION_UNAVAILABLE');
      }
      try {
        bytes = await transformBytes(bytes, Decompression, 'gzip');
      } catch {
        throw new PortableIndexError('The .pdfindex backup is corrupt or truncated.', 'CORRUPT_PACKAGE');
      }
    }
    let envelope;
    try {
      envelope = JSON.parse(decoder.decode(bytes));
    } catch {
      throw new PortableIndexError('The .pdfindex backup is corrupt or truncated.', 'CORRUPT_PACKAGE');
    }
    if (envelope?.format !== FORMAT) throw new PortableIndexError('This is not a PDF Studio Document Intelligence index.', 'FORMAT_MISMATCH');
    if (Number(envelope.formatVersion) !== FORMAT_VERSION) {
      throw new PortableIndexError(`Portable index format ${envelope?.formatVersion ?? 'unknown'} is not supported.`, 'FORMAT_VERSION_MISMATCH');
    }
    if ((isGzip && envelope.encoding !== 'gzip') || (!isGzip && envelope.encoding !== 'identity')) {
      throw new PortableIndexError('The portable index encoding metadata is inconsistent.', 'ENCODING_MISMATCH');
    }
    if (envelope?.payloadChecksum?.algorithm !== 'SHA-256' || !/^[a-f0-9]{64}$/i.test(envelope?.payloadChecksum?.value || '')) {
      throw new PortableIndexError('The portable index checksum is missing or invalid.', 'CHECKSUM_MISSING');
    }
    const record = validateIntelRecord(envelope.payload);
    const sourceMetadataMatches = JSON.stringify(envelope.sourceMetadata ?? null) === JSON.stringify(record.sourceMetadata ?? null);
    if (envelope.schemaVersion !== record.schemaVersion || envelope.fingerprint !== record.fingerprint || Number(envelope.pageCount) !== record.pageCount || String(envelope.documentTitle || '') !== String(record.documentTitle || '') || !sourceMetadataMatches) {
      throw new PortableIndexError('The portable index metadata does not match its payload.', 'METADATA_MISMATCH');
    }
    const actualChecksum = await sha256Hex(utf8Bytes(JSON.stringify(record)));
    if (actualChecksum !== envelope.payloadChecksum.value.toLowerCase()) {
      throw new PortableIndexError('The portable index checksum does not match. The file may be corrupt.', 'CHECKSUM_MISMATCH');
    }
    const normalizedRecord = normalizePortableRecord(record);
    return { envelope, record: normalizedRecord, compressed: isGzip, bytesRead: (await inputBytes(input)).byteLength };
  }

  function completedPageCount(record) {
    return (record?.pages || []).filter(page => page?.stages?.chunks === 'complete' || page?.stages?.text === 'complete').length;
  }

  function ocrPageCount(record) {
    if (Number.isFinite(record?.stats?.ocrPageCount)) return Number(record.stats.ocrPageCount);
    return (record?.pages || []).filter(page => page?.stages?.ocr === 'complete').length;
  }

  function displayStatus(record, processingActive = false) {
    const status = String(record?.status || '').toLowerCase();
    if (status === 'ready') return 'Ready';
    if (status === 'paused') return 'Paused';
    if (status === 'processing') {
      if (processingActive) return completedPageCount(record) > 0 ? 'Partial · Processing' : 'Processing';
      return completedPageCount(record) > 0 ? 'Partial' : 'Paused';
    }
    if (completedPageCount(record) > 0 && completedPageCount(record) < Number(record?.pageCount || 0)) return 'Partial';
    return status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Partial';
  }

  function describeRecord(record, key = `${KEY_PREFIX}${record?.fingerprint || ''}`, options = {}) {
    return {
      key,
      fingerprint: record.fingerprint,
      shortFingerprint: record.fingerprint.slice(0, 8),
      documentTitle: record.documentTitle || 'Untitled PDF',
      schemaVersion: record.schemaVersion,
      pageCount: Number(record.pageCount || 0),
      completedPages: completedPageCount(record),
      status: displayStatus(record, Boolean(options.processingActive)),
      chunks: record.chunks?.length || 0,
      sections: record.sections?.length || 0,
      ocrPages: ocrPageCount(record),
      updatedAt: record.updatedAt || record.createdAt || null,
      logicalBytes: logicalSize(record),
      portableBytes: portableSizes.get(record.fingerprint) || null,
      driveBackup: driveBackups.get(record.fingerprint) || null,
      record
    };
  }

  function createMemoryStore(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
      async entries() { return [...values.entries()]; },
      async get(key) { return values.get(key); },
      async put(key, value) { values.set(key, value); },
      async delete(key) { values.delete(key); },
      snapshot() { return new Map(values); }
    };
  }

  function createIndexedDbStore() {
    async function database() {
      if (typeof idb !== 'function') throw new Error('IndexedDB is unavailable.');
      return idb();
    }
    return {
      async entries() {
        const db = await database();
        return new Promise((resolve, reject) => {
          const output = [];
          const request = db.transaction('kv', 'readonly').objectStore('kv').openCursor();
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return resolve(output);
            output.push([String(cursor.key), cursor.value]);
            cursor.continue();
          };
          request.onerror = () => reject(request.error);
        });
      },
      async get(key) {
        const db = await database();
        return new Promise((resolve, reject) => {
          const request = db.transaction('kv', 'readonly').objectStore('kv').get(key);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      },
      async put(key, value) {
        const db = await database();
        await new Promise((resolve, reject) => {
          const request = db.transaction('kv', 'readwrite').objectStore('kv').put(value, key);
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
        });
      },
      async delete(key) {
        const db = await database();
        await new Promise((resolve, reject) => {
          const request = db.transaction('kv', 'readwrite').objectStore('kv').delete(key);
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
        });
      }
    };
  }

  function createStorageService(options = {}) {
    const store = options.store || createIndexedDbStore();
    const getActiveFingerprint = options.getActiveFingerprint || (() => null);
    const activateRecord = options.activateRecord || (() => {});
    const lifecycle = options.lifecycle || {};
    const isProcessingFingerprint = options.isProcessingFingerprint || (() => false);

    async function prepare(kind, fingerprint, details = {}) {
      const fn = lifecycle[kind];
      return typeof fn === 'function' ? await fn(fingerprint, details) : null;
    }

    async function finalize(kind, fingerprint, details = {}) {
      const fn = lifecycle[kind];
      if (typeof fn === 'function') await fn(fingerprint, details);
    }

    const service = {
      store,
      async enumerate() {
        const entries = await store.entries();
        const indexes = entries
          .filter(([key, value]) => key.startsWith(KEY_PREFIX) && value?.fingerprint && key === `${KEY_PREFIX}${value.fingerprint}`)
          .map(([key, value]) => describeRecord(value, key, { processingActive: isProcessingFingerprint(value.fingerprint) }))
          .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || a.fingerprint.localeCompare(b.fingerprint));
        return { indexes, totalLogicalBytes: indexes.reduce((sum, item) => sum + item.logicalBytes, 0) };
      },
      async get(fingerprint) { return store.get(`${KEY_PREFIX}${fingerprint}`); },
      async remove(fingerprint) {
        const key = `${KEY_PREFIX}${fingerprint}`;
        const existing = await store.get(key);
        if (!existing) return false;
        const token = await prepare('prepareDelete', fingerprint, { existing });
        try {
          await store.delete(key);
          await finalize('finishDelete', fingerprint, { existing, token });
          return true;
        } catch (error) {
          const recoveryExisting = normalizeFailedMutationRecord(existing);
          try {
            await store.put(key, recoveryExisting || existing);
          } catch (rollbackError) {
            console.warn('Could not rewrite the prior Document Intelligence record after delete failure; the original delete error remains authoritative.', rollbackError);
          }
          await finalize('cancelDelete', fingerprint, { existing: recoveryExisting || existing, token, error });
          throw error;
        }
      },
      async clearAllDetailed() {
        const { indexes } = await this.enumerate();
        let cleared = 0;
        const failures = [];
        for (const item of indexes) {
          try {
            if (await this.remove(item.fingerprint)) cleared++;
          } catch (error) {
            failures.push({ fingerprint: item.fingerprint, error });
          }
        }
        return { total: indexes.length, cleared, failed: failures.length, failures };
      },
      async clearAll() {
        const result = await this.clearAllDetailed();
        if (result.failed) {
          const error = new Error(`Cleared ${result.cleared} of ${result.total} Document Intelligence indexes; ${result.failed} could not be deleted.`);
          error.name = 'DocumentIntelligenceClearAllError';
          error.result = result;
          throw error;
        }
        return result.cleared;
      },
      async exportRecord(fingerprint, exportOptions = {}) {
        const record = await this.get(fingerprint);
        if (!record) throw new PortableIndexError('No local Document Intelligence index exists for this PDF.', 'NOT_FOUND');
        return createPortablePackage(record, exportOptions);
      },
      async importPackage(input, importOptions = {}) {
        const decoded = await decodePortablePackage(input, importOptions);
        const record = decoded.record;
        const activeFingerprint = importOptions.activeFingerprint === undefined ? getActiveFingerprint() : importOptions.activeFingerprint;
        if (activeFingerprint && activeFingerprint !== record.fingerprint) {
          throw new PortableIndexError('This index belongs to a different PDF or PDF revision. The active PDF was not changed.', 'FINGERPRINT_MISMATCH');
        }
        const key = `${KEY_PREFIX}${record.fingerprint}`;
        const existing = await store.get(key);
        let decision = existing ? importOptions.conflict : 'replace';
        if (typeof decision === 'function') decision = await decision({ existing: describeRecord(existing, key, { processingActive: isProcessingFingerprint(record.fingerprint) }), imported: describeRecord(record, key) });
        if (existing && !['replace', 'keep', 'cancel'].includes(decision)) {
          throw new PortableIndexError('A local index already exists. Choose whether to keep or replace it.', 'CONFLICT');
        }
        if (decision === 'keep' || decision === 'cancel') return { ...decoded, imported: false, decision, existing };
        const token = await prepare('prepareReplace', record.fingerprint, { existing, imported: record });
        try {
          await store.put(key, record);
          if (activeFingerprint && activeFingerprint === record.fingerprint) await activateRecord(record);
          await finalize('finishReplace', record.fingerprint, { existing, imported: record, token });
          return { ...decoded, imported: true, decision: 'replace', existing };
        } catch (error) {
          const recoveryExisting = normalizeFailedMutationRecord(existing);
          try {
            if (recoveryExisting) await store.put(key, recoveryExisting);
            else await store.delete(key);
          } catch (rollbackError) {
            console.warn('Could not rewrite the prior Document Intelligence record after replacement failure; the original import error remains authoritative.', rollbackError);
          }
          await finalize('cancelReplace', record.fingerprint, { existing: recoveryExisting || existing, imported: record, token, error });
          throw error;
        }
      }
    };
    return service;
  }

  function safeDriveName(record) {
    const title = String(record?.documentTitle || 'Document').replace(/\.pdf$/i, '').replace(/[^A-Za-z0-9._ -]+/g, '_').trim().replace(/\s+/g, '_').slice(0, 90) || 'Document';
    return `${title}__${record.fingerprint.slice(0, 8)}.pdfindex`;
  }

  function createDriveClient(options = {}) {
    const fetchImpl = options.fetchImpl || root.fetch?.bind(root);
    const legacyMode = Boolean(options.oauthFactory || options.clientId !== undefined);
    let legacyClientId = String(options.clientId || '').trim();
    let legacyConfigurationChecked = Boolean(legacyClientId || options.clientId !== undefined);
    const oauthFactory = options.oauthFactory || (config => root.google?.accounts?.oauth2?.initTokenClient(config));
    const authProvider = options.authProvider || (!legacyMode ? root.PDFStudioFirebaseDriveAuth : null);
    let accessToken = null;
    let tokenClient = null;
    let folderId = null;

    async function refreshConfiguration() {
      if (authProvider) {
        try { return Boolean(await authProvider.refreshConfiguration?.()); }
        catch { return false; }
      }
      if (legacyClientId || legacyConfigurationChecked) return Boolean(legacyClientId);
      legacyConfigurationChecked = true;
      if (!fetchImpl) return false;
      try {
        const response = await fetchImpl('/api/config', { headers: { Accept: 'application/json' }, cache: 'no-store' });
        if (response.ok) legacyClientId = String((await response.json())?.googleDriveClientId || '').trim();
      } catch {}
      return Boolean(legacyClientId);
    }

    async function ensureLegacyGoogleIdentity() {
      if (!legacyMode) return;
      if (options.oauthFactory || root.google?.accounts?.oauth2?.initTokenClient) return;
      if (!root.document) throw new Error('Google Identity Services is unavailable.');
      await new Promise((resolve, reject) => {
        const existing = root.document.querySelector('script[data-pdfstudio-google-identity]');
        if (existing) {
          if (root.google?.accounts?.oauth2) return resolve();
          existing.addEventListener('load', resolve, { once: true });
          existing.addEventListener('error', reject, { once: true });
          return;
        }
        const script = root.document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.dataset.pdfstudioGoogleIdentity = '1';
        script.onload = resolve;
        script.onerror = () => reject(new Error('Google Identity Services could not load.'));
        root.document.head.appendChild(script);
      });
    }

    async function connect() {
      if (authProvider) {
        if (!await refreshConfiguration()) throw new Error('Google Drive backup is unavailable until Firebase Google Authentication is configured for this PDF Studio deployment.');
        const result = await authProvider.connect();
        const token = authProvider.getAccessToken?.() || result?.accessToken || null;
        if (!token) throw new Error('Google Drive sign-in completed without an access token. Please reconnect and approve Drive access.');
        accessToken = token;
        return { connected: true, scope: DRIVE_SCOPE, account: result?.account || authProvider.getAccount?.() || null };
      }
      await refreshConfiguration();
      if (!legacyClientId) throw new Error('Google Drive backup is unavailable until GOOGLE_DRIVE_CLIENT_ID is configured.');
      await ensureLegacyGoogleIdentity();
      if (!tokenClient) tokenClient = oauthFactory({ client_id: legacyClientId, scope: DRIVE_SCOPE, callback: () => {} });
      const token = await new Promise((resolve, reject) => {
        tokenClient.callback = response => response?.error ? reject(new Error(response.error_description || response.error)) : resolve(response.access_token);
        tokenClient.requestAccessToken({ prompt: accessToken ? '' : 'consent' });
      });
      accessToken = token;
      return { connected: true, scope: DRIVE_SCOPE };
    }

    async function disconnect() {
      const token = accessToken;
      accessToken = null;
      folderId = null;
      if (authProvider) await authProvider.disconnect?.();
      else if (token && root.google?.accounts?.oauth2?.revoke) await new Promise(resolve => root.google.accounts.oauth2.revoke(token, resolve));
      return { connected: false };
    }

    async function clearExpiredDriveAuthorization() {
      accessToken = null;
      folderId = null;
      try { authProvider?.clearAccessToken?.(); } catch {}
    }

    async function request(url, init = {}) {
      if (!accessToken) await connect();
      const response = await fetchImpl(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${accessToken}` } });
      if (response.status === 401) {
        await clearExpiredDriveAuthorization();
        const error = new Error('Your Google Drive session expired. Reconnect Google Drive and try again.');
        error.code = 'DRIVE_AUTH_EXPIRED';
        error.status = 401;
        throw error;
      }
      if (!response.ok) {
        let message = `Google Drive request failed (${response.status}).`;
        try { message = (await response.json())?.error?.message || message; } catch {}
        throw new Error(message);
      }
      return response;
    }

    async function listFiles(query, fields = 'files(id,name,modifiedTime,size,appProperties)') {
      const params = new URLSearchParams({ q: query, spaces: 'drive', fields, pageSize: '100', orderBy: 'modifiedTime desc' });
      return (await request(`https://www.googleapis.com/drive/v3/files?${params}`)).json();
    }

    async function ensureFolder() {
      if (folderId) return folderId;
      const query = `trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='${DRIVE_FOLDER_MARKER_KEY}' and value='1' }`;
      const found = await listFiles(query, 'files(id,name)');
      if (found.files?.[0]) return (folderId = found.files[0].id);
      const response = await request('https://www.googleapis.com/drive/v3/files?fields=id,name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'PDF Studio - Document Intelligence Indexes', mimeType: 'application/vnd.google-apps.folder', appProperties: { [DRIVE_FOLDER_MARKER_KEY]: '1' } })
      });
      return (folderId = (await response.json()).id);
    }

    function backupQuery(fingerprint) {
      return `trashed=false and appProperties has { key='${DRIVE_MARKER_KEY}' and value='1' } and appProperties has { key='fingerprint' and value='${fingerprint}' }`;
    }

    async function findBackup(fingerprint) {
      const found = await listFiles(backupQuery(fingerprint));
      return found.files?.[0] || null;
    }

    async function uploadMultipart(metadata, bytes, fileId = null) {
      const boundary = `pdfstudio_${Math.random().toString(36).slice(2)}`;
      const body = new Blob([
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
        `--${boundary}\r\nContent-Type: application/vnd.pdfstudio.pdfindex\r\n\r\n`,
        bytes,
        `\r\n--${boundary}--`
      ]);
      const base = fileId ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}` : 'https://www.googleapis.com/upload/drive/v3/files';
      const response = await request(`${base}?uploadType=multipart&fields=id,name,modifiedTime,size,appProperties`, {
        method: fileId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body
      });
      return response.json();
    }

    async function backup(record, packageResult = null) {
      validateIntelRecord(record);
      const portable = packageResult || await createPortablePackage(record);
      const existing = await findBackup(record.fingerprint);
      const parent = existing ? undefined : [await ensureFolder()];
      const metadata = {
        name: safeDriveName(record),
        ...(parent ? { parents: parent } : {}),
        appProperties: {
          [DRIVE_MARKER_KEY]: '1',
          fingerprint: record.fingerprint,
          portableFormatVersion: String(FORMAT_VERSION),
          documentIntelligenceSchema: record.schemaVersion
        }
      };
      const file = await uploadMultipart(metadata, portable.bytes, existing?.id || null);
      const info = { ...file, backedUpAt: file.modifiedTime || new Date().toISOString(), updatedExisting: Boolean(existing) };
      driveBackups.set(record.fingerprint, info);
      return info;
    }

    async function backupAll(records) {
      const sorted = [...records].sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
      const output = [];
      for (const record of sorted) output.push(await backup(record));
      return output;
    }

    async function listBackups() {
      const result = await listFiles(`trashed=false and appProperties has { key='${DRIVE_MARKER_KEY}' and value='1' }`);
      for (const file of result.files || []) if (file.appProperties?.fingerprint) driveBackups.set(file.appProperties.fingerprint, { ...file, backedUpAt: file.modifiedTime });
      return result.files || [];
    }

    async function download(fileId) {
      const response = await request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
      return new Uint8Array(await response.arrayBuffer());
    }

    return {
      scope: DRIVE_SCOPE,
      authMode: authProvider ? 'firebase' : 'legacy-injected',
      get clientId() { return legacyClientId; },
      refreshConfiguration,
      connect,
      disconnect,
      isConfigured: () => authProvider ? Boolean(authProvider.isConfigured?.()) : Boolean(legacyClientId),
      isConnected: () => Boolean(accessToken),
      getAccount: () => authProvider?.getAccount?.() || null,
      getConfigurationStatus: () => authProvider?.getConfigurationStatus?.() || { source: legacyClientId ? 'legacy-injected' : 'none', configured: Boolean(legacyClientId), initialized: Boolean(accessToken), firebaseSignedIn: false, driveConnected: Boolean(accessToken) },
      findBackup,
      backup,
      backupAll,
      listBackups,
      download,
      _tokenForTest: () => accessToken
    };
  }

  function getActiveFingerprint() {
    const tab = typeof activeTab === 'function' ? activeTab() : null;
    return tab?.cachedFingerprint || (typeof state !== 'undefined' ? state.currentDocFingerprint : null) || null;
  }

  async function activateImportedRecord(record) {
    const lifecycle = root.PDFStudioDocumentIntelligenceLifecycle;
    if (typeof lifecycle?.activateImportedRecord === 'function') {
      await lifecycle.activateImportedRecord(record);
      return;
    }
    if (typeof state === 'undefined' || getActiveFingerprint() !== record.fingerprint) return;
    state.documentIntelligenceByFingerprint?.set(record.fingerprint, record);
    state.docIntelligence = record;
    const tab = typeof activeTab === 'function' ? activeTab() : null;
    if (tab) tab.intelState = { status: record.status || 'paused', progressPct: record.progressPct || 0, statusText: record.statusText || 'Restored portable index' };
    if (typeof updateDocIntelStatusBadge === 'function') updateDocIntelStatusBadge();
  }

  const browserLifecycle = {
    prepareReplace: (fingerprint, details) => root.PDFStudioDocumentIntelligenceLifecycle?.prepareReplace?.(fingerprint, details),
    finishReplace: (fingerprint, details) => root.PDFStudioDocumentIntelligenceLifecycle?.finishReplace?.(fingerprint, details),
    cancelReplace: (fingerprint, details) => root.PDFStudioDocumentIntelligenceLifecycle?.cancelReplace?.(fingerprint, details),
    prepareDelete: (fingerprint, details) => root.PDFStudioDocumentIntelligenceLifecycle?.prepareDelete?.(fingerprint, details),
    finishDelete: (fingerprint, details) => root.PDFStudioDocumentIntelligenceLifecycle?.finishDelete?.(fingerprint, details),
    cancelDelete: (fingerprint, details) => root.PDFStudioDocumentIntelligenceLifecycle?.cancelDelete?.(fingerprint, details)
  };
  const browserService = root.document ? createStorageService({
    getActiveFingerprint,
    activateRecord: activateImportedRecord,
    lifecycle: browserLifecycle,
    isProcessingFingerprint: fingerprint => Boolean(root.PDFStudioDocumentIntelligenceLifecycle?.isProcessing?.(fingerprint))
  }) : null;
  const drive = root.document ? createDriveClient() : null;
  drive?.refreshConfiguration().catch(() => {});

  async function deleteLocalIndex(fingerprint) {
    if (!browserService) throw new Error('Document Intelligence storage is unavailable.');
    if (!fingerprint) throw new Error('A Document Intelligence fingerprint is required.');
    return browserService.remove(fingerprint);
  }

  function fileNameFor(record) { return safeDriveName(record); }

  async function exportFingerprint(fingerprint) {
    const result = await browserService.exportRecord(fingerprint);
    const record = await browserService.get(fingerprint);
    if (typeof downloadBlob === 'function') downloadBlob(result.blob, fileNameFor(record));
    return result;
  }

  function pickIndexFile() {
    return new Promise(resolve => {
      const input = root.document.createElement('input');
      input.type = 'file';
      input.accept = '.pdfindex,application/vnd.pdfstudio.pdfindex,application/gzip,application/json';
      input.onchange = () => resolve(input.files?.[0] || null);
      input.click();
    });
  }

  function comparisonHtml(item) {
    return `<div class="doc-intel-storage-compare"><b>${escapeHtml(item.documentTitle)}</b><span>${escapeHtml(item.status)} · ${item.completedPages}/${item.pageCount} pages · ${escapeHtml(item.schemaVersion)} · ${formatBytes(item.logicalBytes)}</span><span>Updated ${item.updatedAt ? escapeHtml(fmtDate(item.updatedAt)) : 'unknown'}</span></div>`;
  }

  function chooseConflict(details) {
    return new Promise(resolve => showModal('Index Already Exists', `<div class="note">A valid local index already exists for the same PDF fingerprint. Compare both records before choosing.</div><div class="doc-intel-storage-conflict"><div><span class="doc-intel-storage-kicker">Existing</span>${comparisonHtml(details.existing)}</div><div><span class="doc-intel-storage-kicker">Imported</span>${comparisonHtml(details.imported)}</div></div>`, [
      { text: 'Cancel', value: 'cancel' },
      { text: 'Keep Existing', value: 'keep' },
      { text: 'Replace With Imported', primary: true, value: 'replace' }
    ], value => resolve(value || 'cancel'), false));
  }

  async function importFile(file, activeFingerprint = getActiveFingerprint()) {
    if (!file) return null;
    return browserService.importPackage(file, { activeFingerprint, conflict: chooseConflict });
  }

  function siteStorageText(estimate) {
    if (!estimate || !Number.isFinite(estimate.usage) || !Number.isFinite(estimate.quota)) return 'Site storage estimate unavailable';
    return `Site storage: ${formatBytes(estimate.usage)} used of ${formatBytes(estimate.quota)} available`;
  }

  async function storageEstimate() {
    try { return await root.navigator?.storage?.estimate?.(); } catch { return null; }
  }

  function renderDriveState(item) {
    if (!drive?.isConfigured?.()) return 'Drive: Unavailable until configured';
    if (!drive.isConnected()) return 'Drive: Not connected';
    if (!item.driveBackup) return 'Drive: Not backed up';
    return `Drive: Backed up ${item.driveBackup.backedUpAt ? fmtDate(item.driveBackup.backedUpAt) : ''}`.trim();
  }

  async function refreshManager(rootEl) {
    const list = rootEl?.querySelector?.('#docIntelStorageList');
    const summary = rootEl?.querySelector?.('#docIntelStorageSummary');
    const site = rootEl?.querySelector?.('#docIntelSiteStorage');
    if (!list || !summary) return;
    list.innerHTML = '<div class="note">Reading local Document Intelligence indexes…</div>';
    if (drive?.isConnected()) {
      try { await drive.listBackups(); }
      catch (error) {
        if (error?.code === 'DRIVE_AUTH_EXPIRED') {
          const connectButton = rootEl?.querySelector?.('#docIntelDriveConnect');
          const availability = rootEl?.querySelector?.('#docIntelDriveAvailability');
          if (connectButton) connectButton.textContent = 'Connect Google Drive';
          if (availability) availability.textContent = 'Drive: Not connected. Your Google Drive session expired; reconnect to continue backups.';
          toast(error.message, 'error');
        }
      }
    }
    const [{ indexes, totalLogicalBytes }, estimate] = await Promise.all([browserService.enumerate(), storageEstimate()]);
    summary.textContent = `${indexes.length} cached document${indexes.length === 1 ? '' : 's'} · ${formatBytes(totalLogicalBytes)} logical index data`;
    if (site) site.textContent = siteStorageText(estimate);
    if (!indexes.length) {
      list.innerHTML = '<div class="doc-intel-storage-empty">No local Document Intelligence indexes are cached.</div>';
      return;
    }
    list.innerHTML = indexes.map(item => `<article class="doc-intel-storage-item" data-storage-fingerprint="${item.fingerprint}">
      <div class="doc-intel-storage-item-head"><div><b>${escapeHtml(item.documentTitle)}</b><span title="${item.fingerprint}">${item.shortFingerprint}… · ${escapeHtml(item.status)}</span></div><strong>${formatBytes(item.logicalBytes)}</strong></div>
      <div class="doc-intel-storage-meta"><span>${item.completedPages} / ${item.pageCount} pages</span><span>${item.chunks.toLocaleString()} chunks</span><span>${item.sections.toLocaleString()} sections</span><span>${item.ocrPages} OCR pages</span><span>Schema ${escapeHtml(item.schemaVersion)}</span><span>Updated ${item.updatedAt ? escapeHtml(fmtDate(item.updatedAt)) : 'unknown'}</span></div>
      <div class="doc-intel-storage-meta"><span>Logical Index Size: ${formatBytes(item.logicalBytes)}</span><span>${item.portableBytes ? `Portable Backup Size: ${formatBytes(item.portableBytes)}` : 'Portable Backup: Not exported'}</span><span>${escapeHtml(renderDriveState(item))}</span></div>
      <div class="doc-intel-storage-actions"><button data-storage-action="export">Export Index</button><button data-storage-action="drive">Back Up to Drive</button><button class="danger" data-storage-action="delete">Delete Local Index</button></div>
    </article>`).join('');
  }

  async function confirmDrivePrivacy() {
    return root.confirm('Document Intelligence backups may contain extracted PDF text, OCR text, summaries, and document metadata. Continue with Google Drive backup?');
  }

  async function openDriveBrowser() {
    const files = await drive.listBackups();
    showModal('Document Intelligence Drive Backups', `<div class="note">Every restored Drive file is downloaded and validated through the same checksum, schema, and fingerprint checks as manual import.</div><div class="doc-intel-drive-list">${files.length ? files.map(file => `<button data-drive-restore="${escapeHtml(file.id)}" data-drive-fingerprint="${escapeHtml(file.appProperties?.fingerprint || '')}"><b>${escapeHtml(file.name)}</b><span>${file.modifiedTime ? escapeHtml(fmtDate(file.modifiedTime)) : ''}</span></button>`).join('') : '<div class="doc-intel-storage-empty">No PDF Studio index backups found.</div>'}</div>`, [{ text: 'Close', primary: true, value: null }], () => {}, false);
    setTimeout(() => root.document.querySelectorAll('[data-drive-restore]').forEach(button => button.onclick = async () => {
      try {
        const bytes = await drive.download(button.dataset.driveRestore);
        const result = await browserService.importPackage(bytes, { activeFingerprint: getActiveFingerprint(), conflict: chooseConflict });
        toast(result.imported ? 'Drive index restored.' : 'Existing local index kept.', result.imported ? 'success' : '');
      } catch (error) { toast(error.message, 'error'); }
    }), 0);
  }

  function openStorageManager() {
    const body = `<div class="doc-intel-storage-manager">
      <section class="doc-intel-storage-summary"><div><b>Document Intelligence</b><span id="docIntelStorageSummary">Reading cached indexes…</span><span id="docIntelSiteStorage">Site storage estimate unavailable</span></div><button id="docIntelStorageRefresh">Refresh Storage</button></section>
      <div class="doc-intel-storage-toolbar"><button id="docIntelExportCurrent">Export Current Index</button><button id="docIntelImport">Import Index</button><button id="docIntelBackupCurrent" disabled>Back Up Current Index</button><button id="docIntelRestoreCurrent" disabled>Restore Current PDF Index</button><button id="docIntelBackupAll" disabled>Back Up All to Drive</button><button id="docIntelBrowseDrive" disabled>Browse/Restore Index Backups</button><button id="docIntelClearAll" class="danger">Clear All Document Intelligence</button></div>
      <section class="doc-intel-drive-panel"><div><b>Google Drive Backup</b><span id="docIntelDriveAvailability">Checking Google Drive configuration…</span><span id="docIntelFirebaseStatus">Firebase status unavailable</span><span class="doc-intel-privacy">Backups may contain extracted PDF text, OCR text, summaries, and document metadata.</span></div><button id="docIntelDriveConnect" disabled>${drive?.isConnected() ? 'Disconnect Google Drive' : 'Connect Google Drive'}</button></section>
      <div id="docIntelStorageList" class="doc-intel-storage-list"></div>
    </div>`;
    const modal = showModal('Document Intelligence Storage', body, [{ text: 'Close', primary: true, value: null }], () => {}, false);
    const manager = modal?.querySelector?.('.doc-intel-storage-manager') || root.document.querySelector('.doc-intel-storage-manager');
    setTimeout(async () => {
      const driveConfigured = await drive.refreshConfiguration();
      const driveAvailability = manager.querySelector('#docIntelDriveAvailability');
      const firebaseStatus = manager.querySelector('#docIntelFirebaseStatus');
      const connectButton = manager.querySelector('#docIntelDriveConnect');
      const authStatus = drive.getConfigurationStatus?.() || { source: driveConfigured ? 'manual-fallback' : 'none', configured: driveConfigured };
      manager.querySelector('#docIntelBackupCurrent').disabled = !driveConfigured;
      manager.querySelector('#docIntelRestoreCurrent').disabled = !driveConfigured;
      manager.querySelector('#docIntelBackupAll').disabled = !driveConfigured;
      manager.querySelector('#docIntelBrowseDrive').disabled = !driveConfigured;
      connectButton.disabled = false;
      connectButton.textContent = driveConfigured ? (drive.isConnected() ? 'Disconnect Google Drive' : 'Connect Google Drive') : 'Setup help';
      if (authStatus.source === 'ai-studio-native') {
        driveAvailability.textContent = 'Firebase authentication available through the Google AI Studio integration. Allow popups when connecting; Drive access tokens remain only in memory.';
      } else if (authStatus.source === 'manual-fallback') {
        driveAvailability.textContent = 'Firebase authentication available through Advanced / Manual Firebase Configuration. Allow popups when connecting; Drive access tokens remain only in memory.';
      } else {
        driveAvailability.textContent = 'Firebase not configured. In Google AI Studio, enable Firebase Firestore & Auth, then reconnect the generated Firebase Authentication integration to PDF Studio.';
      }
      if (firebaseStatus) firebaseStatus.textContent = authStatus.initializationFailed
        ? 'Firebase initialization failed. Open setup help and check the connected Firebase project.'
        : authStatus.driveConnected ? 'Firebase initialized · Google user signed in · Drive connected'
        : authStatus.firebaseSignedIn ? 'Firebase initialized · Google user signed in · Drive disconnected'
        : authStatus.initialized ? 'Firebase initialized · Google user not yet signed in'
        : authStatus.source === 'ai-studio-native' ? 'Firebase native integration detected'
        : authStatus.source === 'manual-fallback' ? 'Firebase manual fallback detected'
        : 'Firebase not configured';
      refreshManager(manager).catch(error => toast(error.message, 'error'));
      manager.querySelector('#docIntelStorageRefresh').onclick = () => refreshManager(manager);
      manager.querySelector('#docIntelExportCurrent').onclick = async () => {
        try { const fp = getActiveFingerprint(); if (!fp) throw new Error('Open a PDF with a completed or partial index first.'); await exportFingerprint(fp); await refreshManager(manager); } catch (error) { toast(error.message, 'error'); }
      };
      manager.querySelector('#docIntelImport').onclick = async () => {
        try { const file = await pickIndexFile(); const result = await importFile(file); if (result) toast(result.imported ? 'Portable index imported.' : 'Existing local index kept.', result.imported ? 'success' : ''); await refreshManager(manager); } catch (error) { toast(error.message, 'error'); }
      };
      manager.querySelector('#docIntelClearAll').onclick = async () => {
        if (!root.confirm('Clear all local Document Intelligence indexes? PDFs, markups, projects, Document Chat, and recovery data will not be deleted.')) return;
        try {
          const result = await browserService.clearAllDetailed();
          await refreshManager(manager);
          if (result.failed) {
            toast(`Cleared ${result.cleared} of ${result.total} Document Intelligence indexes. ${result.failed} failed and remain available.`, 'error');
          } else {
            toast(`Cleared ${result.cleared} Document Intelligence index${result.cleared === 1 ? '' : 'es'}.`, 'success');
          }
        } catch (error) {
          await refreshManager(manager).catch(() => {});
          toast(`Could not clear Document Intelligence indexes: ${error.message}`, 'error');
        }
      };
      connectButton.onclick = async event => {
        try {
          if (!driveConfigured) {
            showModal('Google Drive Backup Setup', `<div style="max-width:560px;line-height:1.5"><b>Google AI Studio setup</b><ol><li>Open Settings → Integrations in Google AI Studio.</li><li>Enable Firebase Firestore & Auth for this project.</li><li>Let the AI Studio agent connect its generated Firebase Authentication instance to PDF Studio's Firebase adapter.</li><li>Return here and click Connect Google Drive.</li></ol><div style="margin-top:8px;color:#94a3b8">PDF Studio does not use Firestore for Document Intelligence. Advanced/self-hosted deployments can still use the manual Firebase configuration fallback.</div></div>`, [{ text: 'Close', primary: true, value: null }], () => {}, false);
            return;
          }
          const wasConnected = drive.isConnected();
          if (wasConnected) await drive.disconnect(); else await drive.connect();
          const connected = drive.isConnected();
          event.currentTarget.textContent = connected ? 'Disconnect Google Drive' : 'Connect Google Drive';
          driveAvailability.textContent = connected
            ? 'Drive: Connected. The temporary Drive access token is held only in PDF Studio memory.'
            : (wasConnected ? 'Drive: Not connected. The temporary Drive access token was cleared from PDF Studio; Firebase sign-in remains active.' : 'Drive: Not connected. Allow popups for PDF Studio when connecting.');
          const updatedAuthStatus = drive.getConfigurationStatus?.();
          if (firebaseStatus && updatedAuthStatus) firebaseStatus.textContent = updatedAuthStatus.driveConnected
            ? 'Firebase initialized · Google user signed in · Drive connected'
            : updatedAuthStatus.firebaseSignedIn ? 'Firebase initialized · Google user signed in · Drive disconnected'
            : updatedAuthStatus.initialized ? 'Firebase initialized · Google user not yet signed in'
            : updatedAuthStatus.label || 'Firebase status unavailable';
          await refreshManager(manager);
        } catch (error) { toast(error.message, 'error'); }
      };
      manager.querySelector('#docIntelBackupCurrent').onclick = async () => {
        try {
          const fingerprint = getActiveFingerprint();
          if (!fingerprint) throw new Error('Open the PDF whose index you want to back up.');
          const record = await browserService.get(fingerprint);
          if (!record) throw new Error('The active PDF does not have a local Document Intelligence index.');
          if (!await confirmDrivePrivacy()) return;
          if (!drive.isConnected()) await drive.connect();
          await drive.backup(record);
          toast('Current index backed up to Google Drive.', 'success');
          await refreshManager(manager);
        } catch (error) { toast(error.message, 'error'); }
      };
      manager.querySelector('#docIntelRestoreCurrent').onclick = async () => {
        try {
          const fingerprint = getActiveFingerprint();
          if (!fingerprint) throw new Error('Open the PDF whose index you want to restore.');
          if (!drive.isConnected()) await drive.connect();
          const backup = await drive.findBackup(fingerprint);
          if (!backup) throw new Error('No Google Drive index backup matches this exact PDF fingerprint.');
          const bytes = await drive.download(backup.id);
          const result = await browserService.importPackage(bytes, { activeFingerprint: fingerprint, conflict: chooseConflict });
          toast(result.imported ? 'Current PDF index restored.' : 'Existing local index kept.', result.imported ? 'success' : '');
          await refreshManager(manager);
        } catch (error) { toast(error.message, 'error'); }
      };
      manager.querySelector('#docIntelBackupAll').onclick = async () => {
        try {
          if (!await confirmDrivePrivacy()) return;
          if (!drive.isConnected()) await drive.connect();
          const { indexes } = await browserService.enumerate();
          await drive.backupAll(indexes.map(item => item.record));
          toast(`Backed up ${indexes.length} index${indexes.length === 1 ? '' : 'es'} to Google Drive.`, 'success');
          await refreshManager(manager);
        } catch (error) { toast(error.message, 'error'); }
      };
      manager.querySelector('#docIntelBrowseDrive').onclick = async () => {
        try { if (!drive.isConnected()) await drive.connect(); await openDriveBrowser(); } catch (error) { toast(error.message, 'error'); }
      };
      manager.addEventListener('click', async event => {
        const button = event.target.closest('[data-storage-action]');
        if (!button) return;
        const item = button.closest('[data-storage-fingerprint]');
        const fingerprint = item?.dataset.storageFingerprint;
        try {
          if (button.dataset.storageAction === 'export') await exportFingerprint(fingerprint);
          if (button.dataset.storageAction === 'delete') {
            if (!root.confirm('Delete this local Document Intelligence index? The PDF, markups, project state, Document Chat, and recovery data will remain.')) return;
            await deleteLocalIndex(fingerprint);
          }
          if (button.dataset.storageAction === 'drive') {
            if (!await confirmDrivePrivacy()) return;
            if (!drive.isConnected()) await drive.connect();
            await drive.backup(await browserService.get(fingerprint));
            toast('Index backed up to Google Drive.', 'success');
          }
          await refreshManager(manager);
        } catch (error) { toast(error.message, 'error'); }
      });
    }, 0);
    return modal;
  }

  function copyVersionInfo() {
    const text = [
      `${BUILD.productName || 'PDF Studio'} ${BUILD.friendlyVersion || 'M3.23'}`,
      `Build ${BUILD.packageVersion || '3.0.0-m3.23'}`,
      `Document Intelligence ${BUILD.documentIntelligenceSchema || INTEL_SCHEMA}`,
      `Document Chat ${BUILD.documentChatSchema || 'm1.0'}`,
      `Portable Index ${BUILD.portableIndexFormatVersion || FORMAT_VERSION}`,
      `PWA Cache ${BUILD.cacheVersion || ''}`
    ].join('\n');
    return root.navigator?.clipboard?.writeText ? root.navigator.clipboard.writeText(text).then(() => text) : Promise.resolve(text);
  }

  function augmentPreferences() {
    const general = root.document.querySelector('[data-pref-pane="general"]');
    if (general && !root.document.getElementById('pdfStudioAboutM315')) {
      const section = root.document.createElement('div');
      section.className = 'pref-section';
      section.id = 'pdfStudioAboutM315';
      section.innerHTML = `<div class="pref-section-title">About</div><div class="pref-section-body"><div class="pdfstudio-about-grid"><b>${escapeHtml(BUILD.productName || 'PDF Studio')}</b><span>Version ${escapeHtml(BUILD.friendlyVersion || 'M3.23')}</span><span>Build ${escapeHtml(BUILD.packageVersion || '3.0.0-m3.23')}</span><span>Document Intelligence ${escapeHtml(BUILD.documentIntelligenceSchema || INTEL_SCHEMA)}</span><span>Document Chat ${escapeHtml(BUILD.documentChatSchema || 'm1.0')}</span></div><button id="copyPdfStudioVersion" type="button">Copy Version Info</button></div>`;
      general.appendChild(section);
      section.querySelector('#copyPdfStudioVersion').onclick = async () => { await copyVersionInfo(); toast('Version information copied.', 'success'); };
    }
    const storagePane = root.document.querySelector('[data-pref-pane="storage"]');
    if (storagePane && !root.document.getElementById('docIntelStoragePreferencesM315')) {
      const section = root.document.createElement('div');
      section.className = 'pref-section';
      section.id = 'docIntelStoragePreferencesM315';
      section.innerHTML = `<div class="pref-section-title">Document Intelligence Storage</div><div class="pref-section-body"><div class="note">Review local index size, export or import portable .pdfindex backups, and optionally back up indexes to Google Drive.</div><div class="doc-intel-pref-actions"><button id="openDocIntelStorageManager" type="button">Manage Document Intelligence Storage</button><button id="quickExportCurrentIndex" type="button">Export Current Index</button><button id="quickImportIndex" type="button">Import Index</button></div></div>`;
      storagePane.insertBefore(section, storagePane.firstChild);
      section.querySelector('#openDocIntelStorageManager').onclick = openStorageManager;
      section.querySelector('#quickExportCurrentIndex').onclick = async () => { try { const fp = getActiveFingerprint(); if (!fp) throw new Error('Open a PDF with a Document Intelligence index first.'); await exportFingerprint(fp); } catch (error) { toast(error.message, 'error'); } };
      section.querySelector('#quickImportIndex').onclick = async () => { try { const result = await importFile(await pickIndexFile()); if (result) toast(result.imported ? 'Portable index imported.' : 'Existing local index kept.', result.imported ? 'success' : ''); } catch (error) { toast(error.message, 'error'); } };
    }
  }

  if (root.document && typeof openSettings === 'function') {
    const currentOpenSettings = openSettings;
    openSettings = function openSettingsWithStorageM315() {
      const result = currentOpenSettings();
      setTimeout(augmentPreferences, 0);
      return result;
    };
  }

  const api = {
    FORMAT,
    FORMAT_VERSION,
    INTEL_SCHEMA,
    KEY_PREFIX,
    DRIVE_SCOPE,
    PortableIndexError,
    utf8Bytes,
    logicalSize,
    formatBytes,
    sha256Hex,
    validateIntelRecord,
    normalizePortableRecord,
    createPortablePackage,
    decodePortablePackage,
    describeRecord,
    createMemoryStore,
    createIndexedDbStore,
    createStorageService,
    createDriveClient,
    deleteLocalIndex,
    copyVersionInfo,
    openStorageManager,
    portableSizes,
    driveBackups
  };
  root.PDFStudioDocumentIntelligenceStorage = api;
})(globalThis);
