/**
 * Avatar & Initials Utilities
 * Extracts the first letter of the first name and the first letter of the surname.
 */

export function getInitials(fullName?: string): string {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CV';
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  const firstInitial = parts[0].charAt(0).toUpperCase();
  const surnameInitial = parts[parts.length - 1].charAt(0).toUpperCase();
  return `${firstInitial}${surnameInitial}`;
}

export function splitFirstAndLastName(fullName?: string): { first: string; rest: string } {
  const trimmed = (fullName || '').trim();
  if (!trimmed) return { first: 'YOUR', rest: 'NAME' };
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return { first: parts[0], rest: '' };
  return {
    first: parts.slice(0, -1).join(' '),
    rest: parts[parts.length - 1],
  };
}

export function splitEditableNames(fullName?: string): { firstName: string; surname: string } {
  const trimmed = (fullName || '').trim();
  if (!trimmed) return { firstName: '', surname: '' };
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return { firstName: parts[0], surname: '' };
  return {
    firstName: parts.slice(0, -1).join(' '),
    surname: parts[parts.length - 1],
  };
}

export function combineEditableNames(firstName: string, surname: string): string {
  return [firstName.trim(), surname.trim()].filter(Boolean).join(' ');
}

export function resizeImageFileToDataUrl(file: File, maxSize = 320): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('Empty image data'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width || maxSize, img.height || maxSize));
        const width = Math.max(1, Math.round((img.width || maxSize) * scale));
        const height = Math.max(1, Math.round((img.height || maxSize) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}
