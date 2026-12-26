const DEFAULT_REG_PATTERN = 'AA00-AAA-000';
const MASK_ALLOWED_REGEX = /^[Aa0\s\-/_.]+$/;
const MASK_HAS_TOKEN_REGEX = /[Aa0]/;

const escapeRegexChar = (ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Returns true if the pattern uses the simple human mask format
 * (A = letter, 0 = digit, plus separators -, /, _, ., space).
 */
const isMaskPattern = (pattern) => {
  if (typeof pattern !== 'string') return false;
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > 60) return false;
  return MASK_ALLOWED_REGEX.test(trimmed) && MASK_HAS_TOKEN_REGEX.test(trimmed);
};

/**
 * Converts a simple mask like "AA00-AAA-000" to a strict anchored regex
 * like "^[A-Za-z]{2}[0-9]{2}-[A-Za-z]{3}-[0-9]{3}$".
 */
const maskToRegexSource = (mask) => {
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

/**
 * Checks whether a user-entered pattern is valid:
 * - Simple mask containing only A/a (letter), 0 (digit), and separators (-, /, _, ., space)
 * - OR an advanced regex starting with ^ (length <= 200)
 */
const isValidRegistrationPattern = (pattern) => {
  if (typeof pattern !== 'string') return false;
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > 200) return false;

  if (isMaskPattern(trimmed)) {
    return trimmed.length >= 2;
  }

  // Advanced regex must start with ^ so arbitrary plain strings like "2024-CS-101" are caught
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

/**
 * Compiles either a simple mask or a regex pattern into an anchored case-insensitive RegExp.
 */
const compileRegistrationPattern = (pattern) => {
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
  } catch (error) {
    console.error('Invalid pattern provided for registration number validation:', error);
    return null;
  }
};

/**
 * Generates a readable matching example for a simple mask (e.g., AA00-AAA-000 -> AB12-CDE-345).
 */
const generateExampleFromPattern = (pattern) => {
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

/**
 * Validates student registration number strictly against stored mask or regex pattern.
 */
const validateRegistrationNumber = (registrationNumber, pattern) => {
  if (typeof registrationNumber !== 'string' || !registrationNumber.trim()) return false;
  if (typeof pattern !== 'string' || !pattern.trim()) return false;
  const regex = compileRegistrationPattern(pattern);
  if (!regex) return false;
  return regex.test(registrationNumber.trim());
};

/**
 * Builds a clear error message showing the required format and example.
 */
const formatPatternErrorMessage = (registrationNumber, pattern) => {
  const example = generateExampleFromPattern(pattern);
  if (example) {
    return `Invalid Registration Number '${registrationNumber}'. Required format: ${pattern.trim()} (A = letter, 0 = number, e.g. ${example}).`;
  }
  return `Invalid Registration Number '${registrationNumber}'. It must match the required university format (${pattern.trim()}).`;
};

module.exports = validateRegistrationNumber;
module.exports.DEFAULT_REG_PATTERN = DEFAULT_REG_PATTERN;
module.exports.isMaskPattern = isMaskPattern;
module.exports.maskToRegexSource = maskToRegexSource;
module.exports.isValidRegistrationPattern = isValidRegistrationPattern;
module.exports.compileRegistrationPattern = compileRegistrationPattern;
module.exports.generateExampleFromPattern = generateExampleFromPattern;
module.exports.validateRegistrationNumber = validateRegistrationNumber;
module.exports.formatPatternErrorMessage = formatPatternErrorMessage;
