import { NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/adminSession';
import { getRequestSellerEmail } from '@/lib/sellerSession';
import { dbQuery } from '@/lib/db';

const sections = {
  admin: ['confirm_order_by_seller', 'withdrawals', 'support', 'disputes'],
  seller: ['orders', 'notifications', 'support', 'disputes'],
};

export async function POST(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return new Response(null, { status: 415 });
  }
  const data = await request.json().catch(() => null);
  const role = data?.role;
  if ((role !== 'admin' && role !== 'seller') || !sections[role as keyof typeof sections].includes(data.section)) {
    return new Response(null, { status: 400 });
  }
  const account = role === 'admin' ? (await getRequestAdmin(request))?.email : getRequestSellerEmail(request, { allowSuspended: true });
  if (!account) return new Response(null, { status: 401 });
  if (account.trim().toLowerCase() !== data.account) return new Response(null, { status: 403 });

  const validIds = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 500 &&
    value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 512);
  if (!validIds(data.items) || !validIds(data.viewed)) return new Response(null, { status: 400 });
  const items = new Set<string>(data.items);
  if (data.viewed.some((id: string) => !items.has(id))) return new Response(null, { status: 400 });

  const key = [role, data.account, data.section];
  if (data.viewed.length) {
    const saved = await dbQuery(
      'INSERT INTO portal_badge_reads (role, account, section, item_id) SELECT $1, $2, $3, unnest($4::text[]) ON CONFLICT DO NOTHING',
      [...key, data.viewed]
    );
    if (!saved) return new Response(null, { status: 503 });
  }
  const result = await dbQuery<{ item_id: string }>(
    'SELECT item_id FROM portal_badge_reads WHERE role = $1 AND account = $2 AND section = $3 AND item_id = ANY($4::text[])',
    [...key, data.items]
  );
  if (!result) return new Response(null, { status: 503 });
  return NextResponse.json({ viewed: result.rows.map(row => row.item_id) }, { headers: { 'Cache-Control': 'private, no-store' } });
}
