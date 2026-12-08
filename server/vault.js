// Never include Vault response bodies, tokens, or secret values in diagnostics.
export async function readVaultSecret({
  address,
  token,
  namespace,
  mount = 'kv',
  secretPath = 'spotlessbinco-api/minio',
  fetchImpl = fetch,
}) {
  let base;
  try {
    base = new URL(address);
  } catch {
    throw new Error('VAULT_ADDR must be a valid HTTPS origin.');
  }
  if (
    base.protocol !== 'https:' ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== '/'
  ) {
    throw new Error('VAULT_ADDR must be an HTTPS origin without credentials or a path.');
  }
  if (!token || /\s/.test(token)) throw new Error('A nonempty Vault token is required.');
  if (namespace && /[\r\n]/.test(namespace)) throw new Error('Invalid Vault namespace.');
  const segments = `${mount}/${secretPath}`.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Vault mount and secret path must not contain empty or relative segments.');
  }
  const url = new URL(
    `/v1/${encodeURIComponent(mount)}/data/${secretPath.split('/').map(encodeURIComponent).join('/')}`,
    base,
  );
  const headers = { 'X-Vault-Token': token };
  if (namespace) headers['X-Vault-Namespace'] = namespace;
  let response;
  try {
    response = await fetchImpl(url, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    // Safe transport classification only; native messages can contain URLs/headers.
    const code = error.cause?.code || error.code || error.name;
    const safeCode = typeof code === 'string' && /^[A-Z_0-9]+$/i.test(code) ? code : 'transport';
    throw new Error(`Vault request failed (${safeCode}). Check DNS, TLS, and connectivity.`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      `Vault returned HTTP ${response.status}. Check token expiry, policy, and secret path.`,
    );
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('Vault returned an invalid JSON response.');
  }
  const data = payload?.data?.data;
  if (!data || Array.isArray(data) || typeof data !== 'object') {
    throw new Error('Vault response does not contain a KV v2 secret.');
  }
  return { data, version: payload.data.metadata?.version };
}
