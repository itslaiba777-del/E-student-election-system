/**
 * Real facial biometric descriptor comparison utilities
 * Expects 128-dimensional L2-comparable float descriptors (face-api / ResNet-34).
 */

const EXPECTED_DESCRIPTOR_LENGTH = 128;
const DEFAULT_MATCH_THRESHOLD = 0.55;

/**
 * Parses and strictly validates a facial descriptor vector.
 * Rejects empty arrays, non-arrays, non-finite values (NaN/Infinity/null), and wrong lengths.
 * @param {string|Array|Float32Array} raw
 * @returns {number[]|null}
 */
const parseFaceDescriptor = (raw) => {
  try {
    let parsed = raw;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return null;
      parsed = JSON.parse(trimmed);
    }

    if (ArrayBuffer.isView(parsed) && !(parsed instanceof DataView)) {
      parsed = Array.from(parsed);
    } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      // Handle serialized Float32Array objects like { "0": 0.1, "1": -0.2, ... }
      const keys = Object.keys(parsed);
      if (keys.length === EXPECTED_DESCRIPTOR_LENGTH) {
        parsed = Array.from({ length: EXPECTED_DESCRIPTOR_LENGTH }, (_, i) => parsed[String(i)]);
      } else {
        return null;
      }
    }

    if (!Array.isArray(parsed) || parsed.length !== EXPECTED_DESCRIPTOR_LENGTH) {
      return null;
    }

    const numeric = new Array(EXPECTED_DESCRIPTOR_LENGTH);
    let nonZeroCount = 0;

    for (let i = 0; i < EXPECTED_DESCRIPTOR_LENGTH; i++) {
      const val = parsed[i];
      if (typeof val !== 'number' || !Number.isFinite(val) || Math.abs(val) > 10) {
        return null;
      }
      if (val !== 0) nonZeroCount++;
      numeric[i] = val;
    }

    // Reject degenerate all-zero vectors
    if (nonZeroCount === 0) {
      return null;
    }

    return numeric;
  } catch {
    return null;
  }
};

/**
 * Calculates Euclidean distance between two validated 128-dim descriptor vectors.
 * Returns Infinity if either descriptor is invalid.
 */
const calculateEuclideanDistance = (desc1, desc2) => {
  const v1 = parseFaceDescriptor(desc1);
  const v2 = parseFaceDescriptor(desc2);
  if (!v1 || !v2 || v1.length !== v2.length) return Infinity;

  let sumSq = 0;
  for (let i = 0; i < v1.length; i++) {
    const diff = v1[i] - v2[i];
    sumSq += diff * diff;
  }
  return Math.sqrt(sumSq);
};

/**
 * Compares stored vs captured face descriptors and returns detailed result.
 */
const compareFaceEncodings = (storedEncoding, capturedEncoding, threshold = DEFAULT_MATCH_THRESHOLD) => {
  const safeThreshold =
    typeof threshold === 'number' && Number.isFinite(threshold) && threshold > 0 && threshold <= 1.2
      ? threshold
      : DEFAULT_MATCH_THRESHOLD;

  const stored = parseFaceDescriptor(storedEncoding);
  if (!stored) {
    return { matched: false, distance: Infinity, threshold: safeThreshold, reason: 'invalid_stored_encoding' };
  }

  const captured = parseFaceDescriptor(capturedEncoding);
  if (!captured) {
    return { matched: false, distance: Infinity, threshold: safeThreshold, reason: 'invalid_captured_encoding' };
  }

  const distance = calculateEuclideanDistance(stored, captured);
  const matched = Number.isFinite(distance) && distance < safeThreshold;

  return {
    matched,
    distance: Number.isFinite(distance) ? Number(distance.toFixed(4)) : Infinity,
    threshold: safeThreshold,
    reason: matched ? 'matched' : 'mismatch',
  };
};

/**
 * Boolean wrapper kept for compatibility
 */
const verifyFaceEncoding = (storedEncoding, capturedEncoding, threshold = DEFAULT_MATCH_THRESHOLD) => {
  return compareFaceEncodings(storedEncoding, capturedEncoding, threshold).matched;
};

module.exports = {
  EXPECTED_DESCRIPTOR_LENGTH,
  DEFAULT_MATCH_THRESHOLD,
  parseFaceDescriptor,
  calculateEuclideanDistance,
  compareFaceEncodings,
  verifyFaceEncoding,
};
