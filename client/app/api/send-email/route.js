import { NextResponse } from 'next/server';
import crypto from 'crypto';
import nodemailer from 'nodemailer';

const SINGLE_EMAIL_REGEX = /^[^\s@,;<>()[\]\\]+@[^\s@,;<>()[\]\\]+\.[^\s@,;<>()[\]\\]+$/;

function verifyBridgeSecret(providedSecret, expectedSecret) {
  if (!providedSecret || !expectedSecret) return false;
  const a = Buffer.from(providedSecret, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(request) {
  try {
    const expectedSecret = (process.env.MAIL_BRIDGE_SECRET || '').trim();
    if (!expectedSecret) {
      return NextResponse.json(
        { error: 'Email bridge is not configured on this server.' },
        { status: 503 }
      );
    }

    const authHeader = request.headers.get('authorization') || '';
    const providedSecret = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';

    if (!verifyBridgeSecret(providedSecret, expectedSecret)) {
      return NextResponse.json(
        { error: 'Unauthorized email bridge request.' },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const { to, subject, html, text } = body;

    if (typeof to !== 'string' || /[\r\n]/.test(to) || !SINGLE_EMAIL_REGEX.test(to.trim())) {
      return NextResponse.json(
        { error: 'A single valid recipient email address is required.' },
        { status: 400 }
      );
    }

    if (typeof subject !== 'string' || !subject.trim()) {
      return NextResponse.json(
        { error: 'A valid email subject is required.' },
        { status: 400 }
      );
    }

    const cleanTo = to.trim();
    const cleanSubject = subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    const cleanText = typeof text === 'string' ? text : '';
    const cleanHtml = typeof html === 'string' ? html : cleanText;

    const senderUser = (process.env.EMAIL_USER || '').trim();
    const senderPass = (process.env.EMAIL_PASS || '').replace(/\s+/g, '');

    if (!senderUser || !senderPass) {
      return NextResponse.json(
        { error: 'Email service credentials are not configured on this server.' },
        { status: 503 }
      );
    }

    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: {
        user: senderUser,
        pass: senderPass,
      },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 15000,
    });

    const info = await transporter.sendMail({
      from: `"Campus Vote" <${senderUser}>`,
      to: cleanTo,
      subject: cleanSubject,
      text: cleanText,
      html: cleanHtml,
    });

    console.log('[VERCEL MAIL SUCCESS] messageId:', info.messageId);

    return NextResponse.json({
      success: true,
      messageId: info.messageId,
    });
  } catch (error) {
    console.error('[VERCEL MAIL ERROR]:', error?.code || error?.message || 'Unknown error');
    return NextResponse.json(
      { error: 'Failed to dispatch email.' },
      { status: 500 }
    );
  }
}
