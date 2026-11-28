import { defineBackend } from '@aws-amplify/backend';
import { fileURLToPath } from 'node:url';
import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { CfnStage, CorsHttpMethod, HttpApi, HttpMethod } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { Alarm, ComparisonOperator, Dashboard, GraphWidget, Metric, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';

// Cognito (auth), DynamoDB + AppSync (data) i S3 (storage) definiuje Amplify.
const backend = defineBackend({ auth, data, storage });

// Pozostałe usługi (Lambda, API Gateway, SNS, CloudWatch, Location) w osobnym stosie.
const services = backend.createStack('services');
const region = Stack.of(services).region;

// ---------- Amazon SNS: temat z alertami dla admina ----------
const alertsTopic = new Topic(services, 'AdminAlerts', { displayName: 'RunTrack alerty' });
// Adres e-mail NIE jest w kodzie (repozytorium jest publiczne). Ustaw zmienną środowiskową ADMIN_EMAIL.
const adminEmail = process.env.ADMIN_EMAIL;
if (adminEmail) alertsTopic.addSubscription(new EmailSubscription(adminEmail));

// ---------- AWS Lambda ----------
const userStatsTable = backend.data.resources.tables['UserStats'];
const profileTable = backend.data.resources.tables['Profile'];
const scoreTable = backend.data.resources.tables['MonthlyScore'];
const planTable = backend.data.resources.tables['TrainingPlan'];

const apiLogs = new LogGroup(services, 'ApiLogs', {
  retention: RetentionDays.ONE_MONTH,
  removalPolicy: RemovalPolicy.DESTROY,
});

const apiFn = new NodejsFunction(services, 'ApiHandler', {
  entry: fileURLToPath(new URL('./api/handler.ts', import.meta.url)),
  handler: 'handler',
  runtime: Runtime.NODEJS_22_X,
  timeout: Duration.seconds(10),
  memorySize: 256,
  logGroup: apiLogs,
  environment: {
    USER_STATS_TABLE: userStatsTable.tableName,
    ALERTS_TOPIC_ARN: alertsTopic.topicArn,
    USER_POOL_ID: backend.auth.resources.userPool.userPoolId,
    PROFILE_TABLE: profileTable.tableName,
    SCORE_TABLE: scoreTable.tableName,
  },
  // spakuj SDK razem z kodem, żeby nie zależeć od wersji SDK wbudowanej w środowisko Lambdy
  bundling: { externalModules: [], minify: true },
});

userStatsTable.grantReadData(apiFn); // DynamoDB: tylko odczyt tabeli UserStats
profileTable.grant(apiFn, 'dynamodb:UpdateItem'); // po banie: wyłączenie przypomnień
scoreTable.grant(apiFn, 'dynamodb:Scan', 'dynamodb:DeleteItem'); // po banie: usunięcie z rankingu
// Cognito: banowanie kont (Lambda sprawdza grupę "admin" w tokenie)
apiFn.addToRolePolicy(
  new PolicyStatement({
    actions: [
      'cognito-idp:ListUsers',
      'cognito-idp:AdminDisableUser',
      'cognito-idp:AdminEnableUser',
      'cognito-idp:AdminUserGlobalSignOut',
      'cognito-idp:AdminListGroupsForUser',
    ],
    resources: [backend.auth.resources.userPool.userPoolArn],
  })
);
alertsTopic.grantPublish(apiFn); // SNS: publikowanie opinii
apiFn.addToRolePolicy(
  new PolicyStatement({
    actions: ['geo-places:ReverseGeocode'], // Amazon Location Service: nazwa miejsca
    resources: [`arn:aws:geo-places:${region}::provider/default`],
  })
);

// ---------- Amazon API Gateway (HTTP API) ----------
const httpApi = new HttpApi(services, 'RunTrackApi', {
  corsPreflight: {
    allowOrigins: ['*'], // do zawężenia do własnej domeny po wdrożeniu
    allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST, CorsHttpMethod.OPTIONS],
    allowHeaders: ['Authorization', 'Content-Type'],
  },
});
const integration = new HttpLambdaIntegration('ApiIntegration', apiFn);
const authorizer = new HttpUserPoolAuthorizer('UserPoolAuthorizer', backend.auth.resources.userPool, {
  userPoolClients: [backend.auth.resources.userPoolClient],
});

httpApi.addRoutes({ path: '/stats', methods: [HttpMethod.GET], integration }); // publiczne
httpApi.addRoutes({ path: '/feedback', methods: [HttpMethod.POST], integration, authorizer }); // zalogowani
httpApi.addRoutes({ path: '/place', methods: [HttpMethod.GET], integration, authorizer }); // zalogowani
// trasy administratora: grupę "admin" sprawdza dodatkowo sama funkcja Lambda
httpApi.addRoutes({ path: '/admin/banned', methods: [HttpMethod.GET], integration, authorizer });
httpApi.addRoutes({ path: '/admin/ban', methods: [HttpMethod.POST], integration, authorizer });

// ograniczenie liczby zapytań (ochrona przed nadużyciami i spamem na e-mail admina)
const stage = httpApi.defaultStage?.node.defaultChild as CfnStage | undefined;
if (stage) stage.defaultRouteSettings = { throttlingBurstLimit: 20, throttlingRateLimit: 10 };

// ---------- Amazon CloudWatch: alarmy i dashboard ----------
const fiveMin = Duration.minutes(5);
const alarmAction = new SnsAction(alertsTopic);

const lambdaErrors = new Alarm(services, 'LambdaErrorsAlarm', {
  alarmDescription: 'RunTrack: błędy funkcji Lambda API',
  metric: apiFn.metricErrors({ period: fiveMin }),
  threshold: 1,
  evaluationPeriods: 1,
  comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
  treatMissingData: TreatMissingData.NOT_BREACHING,
});
lambdaErrors.addAlarmAction(alarmAction);

const apiMetric = (metricName: string) =>
  new Metric({
    namespace: 'AWS/ApiGateway',
    metricName,
    dimensionsMap: { ApiId: httpApi.apiId },
    statistic: 'Sum',
    period: fiveMin,
  });

const api5xx = new Alarm(services, 'Api5xxAlarm', {
  alarmDescription: 'RunTrack: błędy 5xx w API Gateway',
  metric: apiMetric('5xx'),
  threshold: 1,
  evaluationPeriods: 1,
  comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
  treatMissingData: TreatMissingData.NOT_BREACHING,
});
api5xx.addAlarmAction(alarmAction);

// ---------- przypomnienia e-mail o treningu (EventBridge -> Lambda -> SES) ----------
// Nadawcę (adres zweryfikowany w Amazon SES) podajesz zmienną SENDER_EMAIL; bez niej używamy ADMIN_EMAIL.
const senderEmail = process.env.SENDER_EMAIL || process.env.ADMIN_EMAIL;
if (senderEmail) {
  const remindersLogs = new LogGroup(services, 'RemindersLogs', {
    retention: RetentionDays.ONE_MONTH,
    removalPolicy: RemovalPolicy.DESTROY,
  });
  const remindersFn = new NodejsFunction(services, 'RemindersHandler', {
    entry: fileURLToPath(new URL('./reminders/handler.ts', import.meta.url)),
    handler: 'handler',
    runtime: Runtime.NODEJS_22_X,
    timeout: Duration.minutes(5),
    memorySize: 256,
    logGroup: remindersLogs,
    environment: {
      PROFILE_TABLE: profileTable.tableName,
      PLAN_TABLE: planTable.tableName,
      SENDER_EMAIL: senderEmail,
      APP_URL: process.env.APP_URL || 'https://main.d33f9cgf1ajz7l.amplifyapp.com',
    },
    bundling: { externalModules: [], minify: true },
  });
  profileTable.grantReadData(remindersFn);
  planTable.grantReadData(remindersFn);
  remindersFn.addToRolePolicy(
    new PolicyStatement({
      actions: ['ses:SendEmail'],
      resources: [`arn:aws:ses:${region}:${Stack.of(services).account}:identity/*`],
    })
  );

  // codziennie o 05:00 UTC (06:00 zimą / 07:00 latem w Polsce)
  new Rule(services, 'DailyReminderRule', {
    schedule: Schedule.cron({ minute: '0', hour: '5' }),
    targets: [new LambdaFunction(remindersFn)],
  });

  const remindersErrors = new Alarm(services, 'RemindersErrorsAlarm', {
    alarmDescription: 'RunTrack: błąd wysyłki przypomnień',
    metric: remindersFn.metricErrors({ period: fiveMin }),
    threshold: 1,
    evaluationPeriods: 1,
    comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    treatMissingData: TreatMissingData.NOT_BREACHING,
  });
  remindersErrors.addAlarmAction(alarmAction);
}

const dashboard = new Dashboard(services, 'RunTrackDashboard');
dashboard.addWidgets(
  new GraphWidget({
    title: 'Lambda: wywołania i błędy',
    left: [apiFn.metricInvocations({ period: fiveMin }), apiFn.metricErrors({ period: fiveMin })],
  }),
  new GraphWidget({
    title: 'API: żądania i błędy 5xx',
    left: [apiMetric('Count'), apiMetric('5xx')],
  })
);

// ---------- adres API dla aplikacji (trafia do amplify_outputs.json w sekcji "custom") ----------
backend.addOutput({
  custom: {
    apiUrl: httpApi.apiEndpoint,
    alertsTopicArn: alertsTopic.topicArn,
    region,
  },
});
