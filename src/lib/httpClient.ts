import http from 'http';
import https from 'https';

export interface HttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface HttpRequestOptions {
  url: string;
  headers?: Record<string, string>;
  bypassSsl?: boolean;
  timeoutMs?: number;
  maxRedirects?: number;
}

function isSameAuthScope(originalUrl: URL, redirectUrl: URL): boolean {
  const origHost = originalUrl.hostname.toLowerCase();
  const nextHost = redirectUrl.hostname.toLowerCase();
  if (origHost === nextHost) {
    return true;
  }
  // Bitbucket Cloud redirects between api.bitbucket.org and bitbucket.org
  if (
    (origHost === 'bitbucket.org' || origHost.endsWith('.bitbucket.org')) &&
    (nextHost === 'bitbucket.org' || nextHost.endsWith('.bitbucket.org'))
  ) {
    return true;
  }
  return false;
}

/**
 * Performs an HTTP or HTTPS GET request with optional SSL verification bypass
 * (for self-signed on-premise certificates) and redirect handling.
 */
export async function performHttpGet(
  options: HttpRequestOptions,
  providerLabel = 'Remote API'
): Promise<HttpResponse> {
  const {
    url,
    headers = {},
    bypassSsl = false,
    timeoutMs = 15000,
    maxRedirects = 5,
  } = options;

  let currentUrl: URL;
  try {
    currentUrl = new URL(url);
  } catch (err) {
    throw new Error(`Invalid URL or connection parameters: ${(err as Error).message}`);
  }

  let currentHeaders = { ...headers };

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
    const response = await executeSingleGet(currentUrl, currentHeaders, bypassSsl, timeoutMs, providerLabel);

    const isRedirect =
      response.statusCode === 301 ||
      response.statusCode === 302 ||
      response.statusCode === 303 ||
      response.statusCode === 307 ||
      response.statusCode === 308;

    if (!isRedirect || !response.headers.location) {
      return response;
    }

    if (redirectCount === maxRedirects) {
      throw new Error(`${providerLabel} exceeded maximum redirects (${maxRedirects})`);
    }

    const nextUrl = new URL(response.headers.location, currentUrl);
    if (!isSameAuthScope(currentUrl, nextUrl)) {
      const sanitizedHeaders: Record<string, string> = {};
      for (const [key, value] of Object.entries(currentHeaders)) {
        const lower = key.toLowerCase();
        if (lower !== 'authorization' && lower !== 'private-token') {
          sanitizedHeaders[key] = value;
        }
      }
      currentHeaders = sanitizedHeaders;
    }

    currentUrl = nextUrl;
  }

  throw new Error(`${providerLabel} request failed unexpectedly.`);
}

function executeSingleGet(
  urlObj: URL,
  headers: Record<string, string>,
  bypassSsl: boolean,
  timeoutMs: number,
  providerLabel: string
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const isHttp = urlObj.protocol === 'http:';
    const transport = isHttp ? http : https;
    const defaultPort = isHttp ? 80 : 443;

    const requestOptions: https.RequestOptions = {
      hostname: urlObj.hostname,
      port: urlObj.port || defaultPort,
      path: urlObj.pathname + urlObj.search,
      method: 'GET',
      headers,
      ...(isHttp ? {} : { rejectUnauthorized: !bypassSsl }),
    };

    const req = transport.request(requestOptions, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        resolve({
          statusCode: res.statusCode || 0,
          headers: res.headers,
          body: data,
        });
      });
    });

    req.on('error', (err) => {
      reject(new Error(`${providerLabel} connection error: ${err.message}`));
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      reject(new Error(`${providerLabel} request timed out (${Math.round(timeoutMs / 1000)} seconds)`));
    });

    req.end();
  });
}

export function extractApiErrorMessage(
  statusCode: number,
  body: string,
  providerLabel: string
): string {
  let errorMsg = `${providerLabel} returned status code ${statusCode}`;
  try {
    const errorObj = JSON.parse(body);
    if (errorObj.message || errorObj.error) {
      const detail =
        typeof errorObj.error === 'object' && errorObj.error !== null
          ? errorObj.error.message || JSON.stringify(errorObj.error)
          : errorObj.message || errorObj.error;
      errorMsg += `: ${detail}`;
    } else if (Array.isArray(errorObj.errors) && errorObj.errors.length > 0) {
      const firstErr = errorObj.errors[0];
      errorMsg += `: ${firstErr.message || JSON.stringify(firstErr)}`;
    }
  } catch {
    if (body.trim()) {
      errorMsg += `: ${body.trim().substring(0, 150)}`;
    }
  }
  return errorMsg;
}
