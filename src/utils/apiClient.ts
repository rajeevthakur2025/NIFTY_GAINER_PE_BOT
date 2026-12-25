import { readJsonApiResponse } from './apiResponse';

export interface JsonApiResponse<T> {
  response: Response;
  data: T;
}

export interface ApiClient {
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  json: <T>(path: string, requestName: string, init?: RequestInit) => Promise<JsonApiResponse<T>>;
}

type FetchFunction = typeof fetch;

export function createApiClient(fetcher: FetchFunction = (...args) => globalThis.fetch(...args)): ApiClient {
  const apiFetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(path, 'http://api-client.invalid');
    if (
      !path.startsWith('/api/') ||
      url.origin !== 'http://api-client.invalid' ||
      !url.pathname.startsWith('/api/')
    ) {
      throw new Error('API client only accepts same-origin /api/ paths.');
    }

    return fetcher(path, {
      ...init,
      credentials: init.credentials ?? 'same-origin'
    });
  };

  const apiJson = async <T>(path: string, requestName: string, init?: RequestInit): Promise<JsonApiResponse<T>> => {
    const response = await apiFetch(path, init);
    const data = await readJsonApiResponse<T>(response, requestName);
    return { response, data };
  };

  return { fetch: apiFetch, json: apiJson };
}

const apiClient = createApiClient();
export const apiFetch = apiClient.fetch;
export const apiJson = apiClient.json;