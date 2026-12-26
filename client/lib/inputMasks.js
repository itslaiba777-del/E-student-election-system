// Shared frontend input sanitization & auto-masking helpers

export const sanitizeLettersOnly = (value) => {
  return String(value || '')
    .replace(/[^A-Za-z\s]/g, '')
    .replace(/^\s+/, '')
    .replace(/\s{2,}/g, ' ');
};

export const isValidLettersOnly = (value) => {
  const trimmed = String(value || '').trim();
  return /^[A-Za-z]+(?:\s[A-Za-z]+)*$/.test(trimmed);
};

// CNIC auto-mask: XXXXX-XXXXXXX-X (13 digits, 15 chars max)
export const CNIC_MAX_LENGTH = 15;

export const formatCNIC = (value) => {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 13);
  if (digits.length <= 5) return digits;
  if (digits.length <= 12) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
};

export const isValidCNIC = (value) => {
  return /^\d{5}-\d{7}-\d$/.test(String(value || '').trim());
};

// Pakistan Mobile auto-mask: +92 3XX-XXXXXXX (10 digits after +92, 15 chars max)
export const PK_MOBILE_PREFIX = '+92 ';
export const PK_MOBILE_MAX_LENGTH = 15;

export const formatPkMobile = (value) => {
  const raw = String(value || '');
  if (!raw.trim()) return PK_MOBILE_PREFIX;

  const digits = raw.replace(/\D/g, '');
  let local = digits;

  if (raw.trim().startsWith('+92') || digits.startsWith('92')) {
    local = digits.slice(2);
  } else if (digits.startsWith('0')) {
    local = digits.slice(1);
  }

  // Strip extra leading zeros after +92
  local = local.replace(/^0+/, '').slice(0, 10);

  if (local.length === 0) return PK_MOBILE_PREFIX;
  if (local.length <= 3) return `${PK_MOBILE_PREFIX}${local}`;
  return `${PK_MOBILE_PREFIX}${local.slice(0, 3)}-${local.slice(3)}`;
};

export const isValidPkMobile = (value) => {
  return /^\+92\s3\d{2}-\d{7}$/.test(String(value || '').trim());
};

// Batch auto-mask: YYYY-YYYY (8 digits, 9 chars max)
export const formatBatch = (value) => {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 4) return digits;
  return `${digits.slice(0, 4)}-${digits.slice(4)}`;
};

// Semester: digits only (1-12, max 2 chars)
export const formatSemester = (value) => {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 2);
  if (!digits) return '';
  const num = parseInt(digits, 10);
  if (num > 12) return digits.slice(0, 1);
  return digits;
};

// CGPA: digits & optional decimal (0.00 - 4.00)
export const formatCgpa = (value) => {
  let clean = String(value || '').replace(/[^0-9.]/g, '');
  const firstDot = clean.indexOf('.');
  if (firstDot !== -1) {
    clean = clean.slice(0, firstDot + 1) + clean.slice(firstDot + 1).replace(/\./g, '');
    const [intPart, decPart] = clean.split('.');
    const safeInt = intPart.slice(0, 1);
    if (safeInt && parseInt(safeInt, 10) > 4) return '4';
    if (safeInt === '4') {
      const safeDec = decPart.replace(/[^0]/g, '').slice(0, 2);
      return `${safeInt}.${safeDec}`;
    }
    return `${safeInt}.${decPart.slice(0, 2)}`;
  }
  const safe = clean.slice(0, 1);
  if (safe && parseInt(safe, 10) > 4) return '4';
  return safe;
};

// Digits-only utility
export const sanitizeDigitsOnly = (value, maxLen) => {
  const digits = String(value || '').replace(/\D/g, '');
  return typeof maxLen === 'number' ? digits.slice(0, maxLen) : digits;
};
