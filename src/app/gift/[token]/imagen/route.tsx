import { giftshopAdminClient } from '@/lib/giftshop/data'
import { loadGiftPictureCard } from '@/lib/giftshop/giftPictureCard'
import { giftPictureResponse } from '@/lib/giftshop/giftPictureImage'

export const dynamic = 'force-dynamic'

// The gift picture as a PNG, for the email and for saving. The page and the
// picture share the card's one secret link (its view token): whoever has the
// link may see both, and nothing else identifies the card here.
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const picture = await loadGiftPictureCard(giftshopAdminClient(), token)
    if (!picture) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
    const download = new URL(request.url).searchParams.get('descargar') === '1'
    return await giftPictureResponse(picture.kind, picture.source, { download })
  } catch (e) {
    // The reason is logged, never the token. A failed read is not "no card".
    console.error('gift picture failed:', e instanceof Error ? e.message : String(e))
    return new Response('Try again shortly', { status: 503, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
  }
}
