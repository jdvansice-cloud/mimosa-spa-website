import { finishSignInLink } from '@/lib/portal/authCallback'

export async function GET(request: Request) {
  return finishSignInLink(request, { portal: '/portal', login: '/portal/login' })
}
