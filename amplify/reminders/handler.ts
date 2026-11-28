// Codzienne przypomnienia e-mail o treningu z planu.
// Uruchamiane przez Amazon EventBridge (raz dziennie rano). Wysyła wiadomość tylko osobom, które
// włączyły przypomnienia w profilu i mają zapisany plan z jednostką na dzisiaj.
import { DynamoDBClient, GetItemCommand, ScanCommand } from '@aws-sdk/client-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

const ddb = new DynamoDBClient({});
const ses = new SESv2Client({});

const TYPE_LABEL: Record<string, string> = {
  easy: 'Spokojny bieg',
  long: 'Długie wybieganie',
  tempo: 'Tempo',
  interval: 'Interwały',
  race: 'Start',
};

// dzisiejsza data (RRRR-MM-DD) w polskiej strefie czasowej
export const todayInWarsaw = (now: Date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export function sessionFor(planJson: string, date: string): any | null {
  try {
    const plan = JSON.parse(planJson);
    for (const w of plan.weeks ?? []) {
      for (const s of w.sessions ?? []) if (s.date === date) return s;
    }
  } catch {
    /* uszkodzony plan: pomijamy */
  }
  return null;
}

export function buildMessage(nickname: string, s: any, appUrl: string) {
  const km = String(Math.round(Number(s.distanceKm) * 10) / 10).replace('.', ',');
  const label = TYPE_LABEL[s.type] ?? 'Trening';
  const subject = `RunTrack: dziś ${label.toLowerCase()}, ${km} km`;
  const text = [
    `Cześć ${nickname || 'biegaczu'}!`,
    '',
    `Dziś w Twoim planie: ${s.title} (${km} km).`,
    s.detail,
    '',
    `Otwórz plan i zacznij bieg: ${appUrl.replace(/\/$/, '')}/plan`,
    '',
    'Przypomnienia wyłączysz w aplikacji: Profil → „Przypomnienia o treningu”.',
  ].join('\n');
  return { subject, text };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const handler = async (event: { date?: string } = {}) => {
  const profileTable = process.env.PROFILE_TABLE;
  const planTable = process.env.PLAN_TABLE;
  const sender = process.env.SENDER_EMAIL;
  const appUrl = process.env.APP_URL ?? '';
  if (!profileTable || !planTable || !sender) throw new Error('Brak konfiguracji (PROFILE_TABLE, PLAN_TABLE, SENDER_EMAIL)');

  // do testów z konsoli: { "date": "2026-12-01" } udaje inny dzień
  const date = event.date && /^\d{4}-\d{2}-\d{2}$/.test(event.date) ? event.date : todayInWarsaw();

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let key: Record<string, any> | undefined;
  let pages = 0;

  do {
    const out = await ddb.send(
      new ScanCommand({
        TableName: profileTable,
        ExclusiveStartKey: key,
        FilterExpression: '#on = :t',
        ProjectionExpression: '#id, #n, #e',
        ExpressionAttributeNames: { '#on': 'remindersOn', '#id': 'id', '#n': 'nickname', '#e': 'email' },
        ExpressionAttributeValues: { ':t': { BOOL: true } },
      })
    );

    for (const p of out.Items ?? []) {
      const id = (p.id as any)?.S;
      const email = (p.email as any)?.S;
      const nickname = (p.nickname as any)?.S ?? '';
      if (!id || !email || !EMAIL.test(email)) {
        skipped += 1;
        continue;
      }
      const planItem = await ddb.send(
        new GetItemCommand({ TableName: planTable, Key: { id: { S: id } }, ProjectionExpression: 'planJson' })
      );
      const planJson = (planItem.Item?.planJson as any)?.S;
      const session = planJson ? sessionFor(planJson, date) : null;
      if (!session) {
        skipped += 1;
        continue;
      }

      const msg = buildMessage(nickname, session, appUrl);
      try {
        await ses.send(
          new SendEmailCommand({
            FromEmailAddress: `RunTrack <${sender}>`,
            Destination: { ToAddresses: [email] },
            Content: {
              Simple: {
                Subject: { Data: msg.subject, Charset: 'UTF-8' },
                Body: { Text: { Data: msg.text, Charset: 'UTF-8' } },
              },
            },
          })
        );
        sent += 1;
      } catch (e) {
        failed += 1;
        // w logach nie zapisujemy adresu e-mail
        console.error('Nie wysłano przypomnienia', id, (e as Error).name);
      }
      await sleep(250); // łagodnie dla limitów SES
    }
    key = out.LastEvaluatedKey;
    pages += 1;
  } while (key && pages < 100);

  console.log(JSON.stringify({ date, sent, failed, skipped }));
  // błąd zapali alarm CloudWatch i wyśle powiadomienie do admina przez SNS
  if (failed > 0) throw new Error(`Nie wysłano ${failed} przypomnień`);
  return { date, sent, failed, skipped };
};
