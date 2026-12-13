/** Keep the canonical character list compact on SSR links and client filter submissions. */
export function characterQuery(params: URLSearchParams, characters: readonly string[]) {
  const query = new URLSearchParams(params);
  if (characters.length) query.set('character', characters.join(','));
  else query.delete('character');
  return query.size ? `?${query.toString().replace(/(^|&)character=[^&]+/g, match => match.replace(/%2C/g, ','))}` : '';
}
