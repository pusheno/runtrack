// Jedna funkcja Lambda obsługująca trasy API Gateway:
//   GET  /stats     (publiczne)       zbiorcze statystyki społeczności z tabeli UserStats (DynamoDB)
//   POST /feedback  (zalogowani)      opinia użytkownika wysyłana e-mailem do admina (SNS)
//   GET  /place     (zalogowani)      nazwa miejsca dla współrzędnych (Amazon Location Service)
//   GET  /admin/banned (admin)        lista zbanowanych użytkowników (Cognito)
//   POST /admin/ban    (admin)        zablokowanie / odblokowanie konta (Cognito)
import { DeleteItemCommand, DynamoDBClient, ScanCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import {
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminListGroupsForUserCommand,
  AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { GeoPlacesClient, ReverseGeocodeCommand } from '@aws-sdk/client-geo-places';

type HttpEvent = {
  routeKey: string;
  queryStringParameters?: Record<string, string | undefined>;
  body?: string;
  requestContext?: { authorizer?: { jwt?: { claims?: Record<string, string> } } };
};

const ddb = new DynamoDBClient({});
const sns = new SNSClient({});
const geo = new GeoPlacesClient({});
const cognito = new CognitoIdentityProviderClient({});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const claimsOf = (e: HttpEvent) => e.requestContext?.authorizer?.jwt?.claims ?? {};
// grupy w tokenie przychodzą jako tekst, np. "[admin]"
const isAdmin = (e: HttpEvent) =>
  String(claimsOf(e)['cognito:groups'] ?? '')
    .split(/[\s,\[\]]+/)
    .includes('admin');

const json = (statusCode: number, body: unknown, headers: Record<string, string> = {}) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  body: JSON.stringify(body),
});

// ---------- GET /stats ----------
async function communityStats() {
  const table = process.env.USER_STATS_TABLE;
  if (!table) throw new Error('Brak USER_STATS_TABLE');

  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  let runners = 0;
  let totalKm = 0;
  let totalRuns = 0;
  let totalSec = 0;
  let active30 = 0;
  let key: Record<string, any> | undefined;
  let pages = 0;

  do {
    const out = await ddb.send(
      new ScanCommand({
        TableName: table,
        ExclusiveStartKey: key,
        ProjectionExpression: '#k, #r, #s, #l',
        ExpressionAttributeNames: { '#k': 'totalKm', '#r': 'runs', '#s': 'totalSec', '#l': 'lastRun' },
      })
    );
    for (const item of out.Items ?? []) {
      const runs = Number((item.runs as any)?.N ?? 0);
      if (runs > 0) {
        runners += 1;
        totalRuns += runs;
        totalKm += Number((item.totalKm as any)?.N ?? 0);
        totalSec += Number((item.totalSec as any)?.N ?? 0);
        const last = (item.lastRun as any)?.S;
        if (last && last >= cutoff) active30 += 1;
      }
    }
    key = out.LastEvaluatedKey;
    pages += 1;
  } while (key && pages < 100);

  return {
    runners,
    totalRuns,
    totalKm: Math.round(totalKm * 10) / 10,
    active30,
    avgPaceSec: totalKm > 0 ? Math.round(totalSec / totalKm) : null,
  };
}

// ---------- POST /feedback ----------
async function feedback(event: HttpEvent) {
  const topic = process.env.ALERTS_TOPIC_ARN;
  if (!topic) throw new Error('Brak ALERTS_TOPIC_ARN');

  let body: any;
  try {
    body = JSON.parse(event.body ?? '{}');
  } catch {
    return json(400, { error: 'Niepoprawny JSON.' });
  }
  const message = String(body.message ?? '').trim();
  if (message.length < 5 || message.length > 1000) {
    return json(400, { error: 'Wiadomość musi mieć od 5 do 1000 znaków.' });
  }
  const nickname = String(body.nickname ?? '').slice(0, 20).replace(/[\r\n]/g, ' ');
  const claims = event.requestContext?.authorizer?.jwt?.claims ?? {};

  const lines = [`Od: ${nickname || 'nieznany'} (id: ${claims.sub ?? '?'})`];
  // e-mail dołączamy tylko wtedy, gdy użytkownik wyraźnie się na to zgodził
  if (body.contactOk === true && claims.email) lines.push(`E-mail do odpowiedzi: ${claims.email}`);
  lines.push('', message);

  await sns.send(
    new PublishCommand({ TopicArn: topic, Subject: 'RunTrack: nowa opinia', Message: lines.join('\n') })
  );
  return json(200, { ok: true });
}

// ---------- GET /place ----------
async function place(event: HttpEvent) {
  const q = event.queryStringParameters ?? {};
  const lat = Number(q.lat);
  const lng = Number(q.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return json(400, { error: 'Podaj poprawne lat i lng.' });
  }
  const res: any = await geo.send(
    new ReverseGeocodeCommand({ QueryPosition: [lng, lat], Language: 'pl', MaxResults: 1 } as any)
  );
  const address = res?.ResultItems?.[0]?.Address;
  // celowo tylko dzielnica i miejscowość, bez dokładnego adresu
  const name = [address?.District, address?.Locality].filter(Boolean).join(', ');
  return json(200, { place: name || null });
}

// ---------- GET /admin/banned ----------
async function listBanned(event: HttpEvent) {
  if (!isAdmin(event)) return json(403, { error: 'Brak uprawnień.' });
  const pool = process.env.USER_POOL_ID;
  if (!pool) throw new Error('Brak USER_POOL_ID');

  const banned: string[] = [];
  let token: string | undefined;
  let pages = 0;
  do {
    const out: any = await cognito.send(
      new ListUsersCommand({ UserPoolId: pool, Limit: 60, PaginationToken: token, AttributesToGet: ['sub'] })
    );
    for (const u of out.Users ?? []) {
      if (u.Enabled === false) {
        const sub = u.Attributes?.find((a: any) => a.Name === 'sub')?.Value;
        if (sub) banned.push(sub);
      }
    }
    token = out.PaginationToken;
    pages += 1;
  } while (token && pages < 100);
  return json(200, { banned });
}

// po zbanowaniu: wyłącz przypomnienia i usuń wpisy z rankingu (best effort)
async function cleanupAfterBan(userId: string) {
  try {
    if (process.env.PROFILE_TABLE) {
      await ddb.send(
        new UpdateItemCommand({
          TableName: process.env.PROFILE_TABLE,
          Key: { id: { S: userId } },
          UpdateExpression: 'SET remindersOn = :f',
          ConditionExpression: 'attribute_exists(id)',
          ExpressionAttributeValues: { ':f': { BOOL: false } },
        })
      );
    }
  } catch (e) {
    console.warn('Nie wyłączono przypomnień', e);
  }
  try {
    const table = process.env.SCORE_TABLE;
    if (!table) return;
    let key: Record<string, any> | undefined;
    let pages = 0;
    do {
      const out = await ddb.send(
        new ScanCommand({
          TableName: table,
          ExclusiveStartKey: key,
          FilterExpression: 'begins_with(id, :p)',
          ExpressionAttributeValues: { ':p': { S: `${userId}_` } },
          ProjectionExpression: 'id',
        })
      );
      for (const item of out.Items ?? []) {
        await ddb.send(new DeleteItemCommand({ TableName: table, Key: { id: item.id } }));
      }
      key = out.LastEvaluatedKey;
      pages += 1;
    } while (key && pages < 100);
  } catch (e) {
    console.warn('Nie usunięto wyników z rankingu', e);
  }
}

// ---------- POST /admin/ban ----------
async function banUser(event: HttpEvent) {
  if (!isAdmin(event)) return json(403, { error: 'Brak uprawnień.' });
  const pool = process.env.USER_POOL_ID;
  if (!pool) throw new Error('Brak USER_POOL_ID');

  let body: any;
  try {
    body = JSON.parse(event.body ?? '{}');
  } catch {
    return json(400, { error: 'Niepoprawny JSON.' });
  }
  const userId = String(body.userId ?? '');
  const banned = body.banned;
  if (!UUID.test(userId) || typeof banned !== 'boolean') return json(400, { error: 'Niepoprawne dane.' });

  const caller = claimsOf(event).sub;
  if (userId === caller) return json(400, { error: 'Nie możesz zbanować samego siebie.' });

  const found: any = await cognito.send(
    new ListUsersCommand({ UserPoolId: pool, Filter: `sub = "${userId}"`, Limit: 1 })
  );
  const username = found.Users?.[0]?.Username;
  if (!username) return json(404, { error: 'Nie znaleziono użytkownika.' });

  const groups: any = await cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: pool, Username: username }));
  if (groups.Groups?.some((g: any) => g.GroupName === 'admin')) {
    return json(400, { error: 'Nie można zbanować administratora.' });
  }

  if (banned) {
    await cognito.send(new AdminDisableUserCommand({ UserPoolId: pool, Username: username }));
    await cognito.send(new AdminUserGlobalSignOutCommand({ UserPoolId: pool, Username: username })); // unieważnia odświeżanie sesji
    await cleanupAfterBan(userId);
  } else {
    await cognito.send(new AdminEnableUserCommand({ UserPoolId: pool, Username: username }));
  }
  // ślad audytowy w CloudWatch Logs
  console.log(JSON.stringify({ audit: 'ban', by: caller, target: userId, banned }));
  return json(200, { ok: true, banned });
}

export const handler = async (event: HttpEvent) => {
  try {
    switch (event.routeKey) {
      case 'GET /stats':
        return json(200, await communityStats(), { 'Cache-Control': 'public, max-age=60' });
      case 'POST /feedback':
        return await feedback(event);
      case 'GET /place':
        return await place(event);
      case 'GET /admin/banned':
        return await listBanned(event);
      case 'POST /admin/ban':
        return await banUser(event);
      default:
        return json(404, { error: 'Nie znaleziono.' });
    }
  } catch (e) {
    console.error('Błąd obsługi', event.routeKey, e);
    return json(500, { error: 'Błąd serwera.' });
  }
};
