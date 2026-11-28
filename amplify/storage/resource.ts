import { defineStorage } from '@aws-amplify/backend';

// Amazon S3: zdjęcia profilowe. Każdy zalogowany może je odczytać (np. w rankingu),
// zapisywać i usuwać może tylko właściciel swojego zdjęcia.
export const storage = defineStorage({
  name: 'runtrackFiles',
  access: (allow) => ({
    'profile-pictures/{entity_id}/*': [
      allow.authenticated.to(['read']),
      allow.entity('identity').to(['read', 'write', 'delete']),
    ],
  }),
});
