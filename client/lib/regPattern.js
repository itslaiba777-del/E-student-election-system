export const DEFAULT_REG_PATTERN = 'AA00-AAA-000';
const MASK_ALLOWED_REGEX = /^[Aa0\s\-/_.]+$/;
const MASK_HAS_TOKEN_REGEX = /[Aa0]/;

const escapeRegexChar = (ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const isMaskPattern = (pattern) => {
  if (typeof pattern !== 'string') return false;
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > 60) return false;
  return MASK_ALLOWED_REGEX.test(trimmed) && MASK_HAS_TOKEN_REGEX.test(trimmed);
};

export const maskToRegexSource = (mask) => {
  const trimmed = String(mask || '').trim();
  let result = '';
  let i = 0;

  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch === 'A' || ch === 'a') {
      let count = 0;
      while (i < trimmed.length && (trimmed[i] === 'A' || trimmed[i] === 'a')) {
        count++;
        i++;
      }
      result += count === 1 ? '[A-Za-z]' : `[A-Za-z]{${count}}`;
    } else if (ch === '0') {
      let count = 0;
      while (i < trimmed.length && trimmed[i] === '0') {
        count++;
        i++;
      }
      result += count === 1 ? '[0-9]' : `[0-9]{${count}}`;
    } else {
      result += escapeRegexChar(ch);
      i++;
    }
  }

  return `^${result}$`;
};

export const isValidRegistrationPattern = (pattern) => {
  if (typeof pattern !== 'string') return false;
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > 200) return false;

  if (isMaskPattern(trimmed)) {
    return trimmed.length >= 2;
  }

  if (trimmed.startsWith('^')) {
    try {
      new RegExp(trimmed, 'i');
      return true;
    } catch {
      return false;
    }
  }

  return false;
};

export const compileRegistrationPattern = (pattern) => {
  if (typeof pattern !== 'string' || !pattern.trim()) return null;
  const trimmed = pattern.trim();

  try {
    if (isMaskPattern(trimmed)) {
      return new RegExp(maskToRegexSource(trimmed), 'i');
    }
    const anchored =
      trimmed.startsWith('^') && trimmed.endsWith('$')
        ? trimmed
        : `^(?:${trimmed.replace(/^\^/, '').replace(/\$$/, '')})$`;
    return new RegExp(anchored, 'i');
  } catch {
    return null;
  }
};

export const generateExampleFromPattern = (pattern) => {
  if (!isMaskPattern(pattern)) return '';
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const digits = '1234567890';
  let lIdx = 0;
  let dIdx = 0;

  return pattern
    .trim()
    .split('')
    .map((ch) => {
      if (ch === 'A' || ch === 'a') {
        const out = letters[lIdx % letters.length];
        lIdx++;
        return out;
      }
      if (ch === '0') {
        const out = digits[dIdx % digits.length];
        dIdx++;
        return out;
      }
      return ch;
    })
    .join('');
};

export const validateRegistrationNumber = (registrationNumber, pattern) => {
  if (typeof registrationNumber !== 'string' || !registrationNumber.trim()) return false;
  if (typeof pattern !== 'string' || !pattern.trim()) return false;
  const regex = compileRegistrationPattern(pattern);
  if (!regex) return false;
  return regex.test(registrationNumber.trim());
};

export const getPatternHelperText = (pattern) => {
  if (!pattern || !pattern.trim()) return '';
  if (isMaskPattern(pattern)) {
    const example = generateExampleFromPattern(pattern);
    return `Format: ${pattern.trim()} (e.g. ${example})`;
  }
  return `Required format pattern: ${pattern.trim()}`;
};
