export function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

export async function safeFetch(
  url: string,
  options?: RequestInit,
  retries = 3,
  delayMs = 600,
): Promise<Response> {
  let lastErr: any;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, options);
      const contentType = res.headers.get('content-type');
      if (res.ok && contentType && contentType.includes('application/json')) {
        return res;
      }
      if (!res.ok && res.status >= 500) {
        lastErr = new Error(`Server error ${res.status}`);
      } else if (contentType && !contentType.includes('application/json') && res.status === 200) {
        lastErr = new Error('Server starting up');
      } else {
        return res;
      }
    } catch (err) {
      lastErr = err;
    }
    if (i < retries - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs * (i + 1)));
    }
  }
  throw lastErr || new Error('Server is starting up or unreachable. Please try again.');
}

export async function downloadAuthenticatedIcs(
  appointmentId: string,
  confirmationCode: string,
  token: string,
): Promise<void> {
  const res = await safeFetch(`/api/appointments/${appointmentId}/ics`, {
    headers: authHeaders(token),
  });
  if (!res.ok) {
    throw new Error('Unable to download calendar invite.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `BOLO-AI-${confirmationCode}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
