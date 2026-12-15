interface VercelLikeRequest {
  method?: string;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (data: unknown) => void;
}

export default function handler(_req: VercelLikeRequest, res: VercelLikeResponse): void {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  res.status(200).json({
    ok: true,
    aiConfigured: Boolean(key && key !== 'MY_GEMINI_API_KEY'),
  });
}
