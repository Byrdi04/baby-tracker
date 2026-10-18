export const dynamic = 'force-dynamic';

import { redirect } from 'next/navigation';

export default function HeightPage() {
  redirect('/growth?metric=height');
}
