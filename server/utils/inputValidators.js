const isValidAlphaName = (value) => {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && /^[A-Za-z]+(?:\s[A-Za-z]+)*$/.test(trimmed);
};

const isValidCNIC = (value) => {
  if (typeof value !== 'string') return false;
  return /^\d{5}-\d{7}-\d$/.test(value.trim());
};

const isValidPkMobile = (value) => {
  if (typeof value !== 'string') return false;
  return /^\+92\s?3\d{2}-?\d{7}$/.test(value.trim());
};

module.exports = {
  isValidAlphaName,
  isValidCNIC,
  isValidPkMobile,
};
