import { getUrl, remove, uploadData } from 'aws-amplify/storage';

const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 2 * 1024 * 1024;
const notify = () => window.dispatchEvent(new Event('runtrack:avatar'));

// Amazon S3: zdjęcie profilowe (jeden plik na użytkownika)
export async function uploadAvatar(file) {
  if (!file) throw new Error('Nie wybrano pliku.');
  if (!TYPES.includes(file.type)) throw new Error('Dozwolone formaty: JPG, PNG, WebP.');
  if (file.size > MAX_BYTES) throw new Error('Maksymalny rozmiar zdjęcia to 2 MB.');
  await uploadData({
    path: ({ identityId }) => `profile-pictures/${identityId}/avatar`,
    data: file,
    options: { contentType: file.type },
  }).result;
  notify();
}

export async function loadAvatarUrl() {
  try {
    const out = await getUrl({
      path: ({ identityId }) => `profile-pictures/${identityId}/avatar`,
      options: { validateObjectExistence: true, expiresIn: 3600 },
    });
    return out.url.toString();
  } catch (e) {
    return null;
  }
}

export async function removeAvatar() {
  await remove({ path: ({ identityId }) => `profile-pictures/${identityId}/avatar` });
  notify();
}
