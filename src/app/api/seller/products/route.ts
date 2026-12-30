import { sellerPackage } from '@/lib/sellerWalletAdjustmentsServer';
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/adminSession';
import { getRequestSellerEmail } from '@/lib/sellerSession';
import {
  getSellerProductsByEmail,
  saveSellerProductsByEmail,
  readAllSellerProductsMap,
} from '@/lib/sellerProductsServer';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const email = searchParams.get('email') || '';
    const admin = await getRequestAdmin(request);
    if (!email && !admin) return NextResponse.json({ success: false, error: 'Admin sign-in is required.' }, { status: 401 });

    if (email) {
      if (!admin) {
        const normalizedSessionEmail = getRequestSellerEmail(request);
        if (!normalizedSessionEmail) return NextResponse.json({ success: false, error: 'Seller sign-in is required.' }, { status: 401 });
        if (normalizedSessionEmail !== email.trim().toLowerCase()) return NextResponse.json({ success: false, error: 'You can only view your own products.' }, { status: 403 });
      }
      const allMap = readAllSellerProductsMap();
      const normalizedEmail = email.trim().toLowerCase();
      const products = getSellerProductsByEmail(email, allMap);
      const body = JSON.stringify({
        success: true,
        email,
        products,
        count: products.length,
        authoritative: Object.prototype.hasOwnProperty.call(allMap, normalizedEmail),
      });
      const etag = 'W/"' + createHash('sha256').update(body).digest('base64url') + '"';
      const headers = { 'Cache-Control': 'private, no-store', ETag: etag, Vary: 'Cookie' };
      if (request.headers.get('if-none-match') === etag) return new NextResponse(null, { status: 304, headers });
      return new NextResponse(body, { headers: { ...headers, 'Content-Type': 'application/json' } });
    }

    const allMap = readAllSellerProductsMap();
    if (searchParams.get('view') === 'pending') {
      const data = Object.fromEntries(Object.entries(allMap).map(([account, products]) => [
        account,
        Array.isArray(products) ? products.filter(product => {
          const status = String(product?.status || '').trim().toLowerCase().replace(/[ _-]+/g, ' ');
          return status === 'pending' || status.startsWith('pending ') || status.endsWith(' pending') ||
            status.includes('in review') || status === 'under review' || status === 'review';
        }) : [],
      ]));
      return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    return NextResponse.json({
      success: true,
      data: allMap,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to fetch seller products' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { email, products } = body;
    const admin = await getRequestAdmin(request);
    if (!admin) {
      const normalizedSessionEmail = getRequestSellerEmail(request);
      if (!normalizedSessionEmail) return NextResponse.json({ success: false, error: 'Seller sign-in is required.' }, { status: 401 });
      if (normalizedSessionEmail !== String(email || '').trim().toLowerCase()) return NextResponse.json({ success: false, error: 'You can only update products for your seller account.' }, { status: 403 });
    }

    if (!Array.isArray(products)) {
      return NextResponse.json(
        { success: false, error: 'products must be an array' },
        { status: 400 }
      );
    }

    const targetEmail = (email || 'default').trim();
    const { tier } = sellerPackage(targetEmail.toLowerCase());
    if (tier.id !== 'free' && products.length > tier.productLimit) {
      return NextResponse.json({ success: false, error: tier.name + ' allows up to ' + tier.productLimit + ' products.' }, { status: 409 });
    }
    const result = saveSellerProductsByEmail(targetEmail, products);

    return NextResponse.json({
      success: true,
      message: `Successfully saved ${result.count} products for ${targetEmail}`,
      count: result.count,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to save seller products' },
      { status: 500 }
    );
  }
}
