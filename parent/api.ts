export async function api<T>(route: string, data: unknown = {}): Promise<T> {
  const result = await fetch("/api/" + route, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Parent": "1" },
    body: JSON.stringify(data), cache: "no-store",
  });
  const body = await result.json();
  if (result.status === 401) window.dispatchEvent(new Event("signed-out"));
  if (!result.ok) throw Error(body.error || "Нет связи с сервером.");
  return body;
}
