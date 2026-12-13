import { characterQuery as serializeCharacters } from '@dafeiyu/ui/query';

export const characterLimit = 12;

export function parseCharacters(params: URLSearchParams) {
  const ids = params.getAll('character').flatMap(value => value.split(',').map(id => id.trim()));
  return [...new Set(ids.filter(id => id.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)))].slice(0, characterLimit);
}

export function characterQuery(params: URLSearchParams, characters = parseCharacters(params)) {
  return serializeCharacters(params, characters);
}
