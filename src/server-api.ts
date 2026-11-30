export async function serverRequest<T>(route: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api${route}`, options);
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(detail?.error ?? `No se pudo completar la operación (${response.status}).`);
  }
  return response.json();
}
