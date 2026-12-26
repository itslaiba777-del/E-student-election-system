const nodemailer = require('nodemailer');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const { generateOtpEmail } = require('../templates/otpVerificationEmail');
const { generateVoteConfirmationEmail } = require('../templates/voteConfirmationEmail');
const { generateRegistrationStatusEmail } = require('../templates/registrationStatusEmail');
const { generateCandidateStatusEmail } = require('../templates/candidateApplicationStatusEmail');

const SINGLE_EMAIL_REGEX = /^[^\s@,;<>()[\]\\]+@[^\s@,;<>()[\]\\]+\.[^\s@,;<>()[\]\\]+$/;

const getBridgeUrl = () => {
  const rawBase = (process.env.VERCEL_APP_URL || 'https://e-student-election-system.vercel.app').trim().replace(/\/$/, '');
  const fullUrl = `${rawBase}/api/send-email`;
  try {
    const parsed = new URL(fullUrl);
    const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !isLocalHttp) {
      console.warn('⚠️ Ignoring insecure VERCEL_APP_URL (must be https:// or localhost).');
      return null;
    }
    return parsed.toString();
  } catch {
    console.warn('⚠️ Invalid VERCEL_APP_URL configured.');
    return null;
  }
};

const validateRecipient = (to) => {
  if (typeof to !== 'string') {
    throw new Error('Recipient email address must be a single valid email string.');
  }
  const clean = to.trim();
  if (/[\r\n]/.test(clean) || !SINGLE_EMAIL_REGEX.test(clean)) {
    throw new Error('Invalid recipient email address.');
  }
  return clean;
};

const sanitizeSubject = (subject) => {
  if (typeof subject !== 'string' || !subject.trim()) {
    throw new Error('Email subject is required.');
  }
  return subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
};

/**
 * Send email via Vercel HTTPS Bridge (solves Render free-tier SMTP port 465/587 blocking)
 */
const sendViaVercelBridge = async ({ to, subject, text, html }) => {
  const bridgeSecret = (process.env.MAIL_BRIDGE_SECRET || '').trim();
  const bridgeUrl = getBridgeUrl();

  if (!bridgeSecret || !bridgeUrl) {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(bridgeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bridgeSecret}`,
      },
      body: JSON.stringify({
        to,
        subject,
        text,
        html,
      }),
      signal: controller.signal,
    });

    if (res.ok) {
      const data = await res.json();
      console.log('📧 [EMAIL DELIVERED via Vercel Bridge]:', data.messageId);
      return data;
    } else {
      const errData = await res.json().catch(() => ({}));
      console.warn(`⚠️ Vercel bridge HTTP ${res.status}:`, errData.error || res.statusText);
      return null;
    }
  } catch (bridgeErr) {
    console.warn(`⚠️ Vercel bridge network error: ${bridgeErr.message}. Falling back to direct SMTP.`);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
};

/**
 * Direct SMTP Transporter (Fallback for local dev or paid servers)
 */
const getDirectTransporter = (emailUser, emailPass) => {
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {
      user: emailUser,
      pass: emailPass,
    },
    connectionTimeout: 10000,
  });
};

/**
 * Primary sendEmail handler
 */
const sendEmail = async ({ to, subject, text, html }) => {
  const cleanTo = validateRecipient(to);
  const cleanSubject = sanitizeSubject(subject);

  // 1. First attempt: Send via Vercel HTTPS Bridge (uses MAIL_BRIDGE_SECRET + Vercel EMAIL_USER/EMAIL_PASS)
  const bridgeResult = await sendViaVercelBridge({ to: cleanTo, subject: cleanSubject, text, html });
  if (bridgeResult) {
    return bridgeResult;
  }

  // 2. Second attempt: Direct SMTP transport (for local testing or non-blocked hosts)
  const emailUser = (process.env.EMAIL_USER || '').trim();
  const emailPass = (process.env.EMAIL_PASS || '').replace(/\s+/g, '');

  if (!emailUser || !emailPass) {
    throw new Error('Email service is not configured. Configure MAIL_BRIDGE_SECRET (for Vercel bridge) or EMAIL_USER and EMAIL_PASS.');
  }

  try {
    const directTransporter = getDirectTransporter(emailUser, emailPass);
    const mailOptions = {
      from: `Campus Vote <${emailUser}>`,
      to: cleanTo,
      subject: cleanSubject,
      text,
      html: html || text,
    };
    const info = await directTransporter.sendMail(mailOptions);
    console.log('📧 [EMAIL DELIVERED via Direct SMTP]:', info.messageId);
    return info;
  } catch (err) {
    console.error('❌ [EMAIL DELIVERY FAILED]:', err.message);
    throw new Error('Failed to deliver email. Please verify email server settings and try again.');
  }
};

/**
 * Helper: Send 6-digit OTP Verification Email
 */
const sendOtpEmail = async (to, otpCode, expiryMinutes = 5) => {
  const safeExpiry = Math.max(1, Math.min(60, parseInt(expiryMinutes, 10) || 5));
  const html = generateOtpEmail(otpCode, safeExpiry);
  return await sendEmail({
    to,
    subject: 'Campus Vote - Verification Code',
    text: `Your Campus Vote verification code is ${otpCode}. It expires in ${safeExpiry} minute${safeExpiry === 1 ? '' : 's'}.`,
    html,
  });
};

/**
 * Helper: Send Vote Confirmation Receipt Email
 */
const sendVoteConfirmationEmail = async (to, electionName, receiptId) => {
  const html = generateVoteConfirmationEmail(electionName, receiptId);
  return await sendEmail({
    to,
    subject: 'Campus Vote - Vote Receipt & Confirmation',
    text: `Your vote for ${electionName} has been recorded. Receipt ID: ${receiptId}.`,
    html,
  });
};

/**
 * Helper: Send Student Registration Status Email
 */
const sendRegistrationStatusEmail = async (to, status, reason, studentName, regNo) => {
  const safeStatus = typeof status === 'string' ? status : 'updated';
  const html = generateRegistrationStatusEmail(safeStatus, reason, studentName, regNo);
  const subject = safeStatus === 'approved' ? 'Campus Vote - Registration Approved' : 'Campus Vote - Registration Action Required';
  return await sendEmail({
    to,
    subject,
    text: `Your voter registration status is: ${safeStatus.toUpperCase()}.`,
    html,
  });
};

/**
 * Helper: Send Candidate Application Status Email
 */
const sendCandidateStatusEmail = async (to, status, reason, symbolImageUrl, candidateName, positionName, symbolName) => {
  const safeStatus = typeof status === 'string' ? status : 'updated';
  const html = generateCandidateStatusEmail(safeStatus, reason, symbolImageUrl, candidateName, positionName, symbolName);
  const subject = safeStatus === 'approved' ? 'Campus Vote - Candidate Application Approved' : 'Campus Vote - Candidate Application Update';
  return await sendEmail({
    to,
    subject,
    text: `Your candidate application for ${positionName} status: ${safeStatus.toUpperCase()}.`,
    html,
  });
};

module.exports = {
  sendEmail,
  sendOtpEmail,
  sendVoteConfirmationEmail,
  sendRegistrationStatusEmail,
  sendCandidateStatusEmail,
};
