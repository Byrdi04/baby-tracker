export const dynamic = 'force-dynamic';

import { redirect } from 'next/navigation';

export default function WeightPage() {
  redirect('/growth?metric=weight');
}
