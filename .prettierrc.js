module.exports = {
  ...require('gts/.prettierrc.json'),
  bracketSpacing: true,
  // Ignore LF vs CRLF differences (Windows checkout vs Linux/CI).
  endOfLine: 'auto',
};
