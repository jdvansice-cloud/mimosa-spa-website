import { giftshopAdminClient } from '@/lib/giftshop/data'
import { loadGiftPictureCard } from '@/lib/giftshop/giftPictureCard'
import { giftPictureResponse } from '@/lib/giftshop/giftPictureImage'

export const dynamic = 'force-dynamic'

// The gift picture as a PNG, for the email and for saving. The link is the
// card's own view token, like the page it belongs to.
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const picture = await loadGiftPictureCard(giftshopAdminClient(), token)
  if (!picture) return new Response('Not found', { status: 404 })
  const download = new URL(request.url).searchParams.get('descargar') === '1'
  return giftPictureResponse(picture.kind, picture.source, { download })
}
