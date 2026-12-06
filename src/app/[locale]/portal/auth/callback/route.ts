import { finishSignInLink } from '@/lib/portal/authCallback'

export async function GET(request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  return finishSignInLink(request, { portal: `/${locale}/portal`, login: `/${locale}/portal/login` })
}
