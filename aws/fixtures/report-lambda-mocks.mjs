import { registerHooks } from "node:module";

export const services = {};

export class DynamoDBClient {
  send(command) {
    return services.dynamo(command);
  }

  destroy() {}
}

export class S3Client {
  send(command) {
    return services.s3(command);
  }
}

export class SQSClient {
  send(command) {
    return services.sqs(command);
  }
}

export class LambdaClient {
  send(command, options) {
    return services.lambda(command, options);
  }
}

export class SNSClient {
  send(command) {
    return services.sns(command);
  }
}

class Command {
  constructor(input) {
    this.input = input;
  }
}

export class GetItemCommand extends Command {}
export class ScanCommand extends Command {}
export class InvokeCommand extends Command {}
export class PutItemCommand extends Command {}
export class SendMessageCommand extends Command {}
export class UpdateItemCommand extends Command {}
export class PutObjectCommand extends Command {}
export class GetObjectCommand extends Command {}
export class HeadObjectCommand extends Command {}
export class PublishCommand extends Command {}

export default {
  Client: class {
    constructor(options) {
      this.options = options;
    }

    on() {}

    async connect() {
      await services.connect(this.options);
    }

    async query(sql, params) {
      return services.query(sql, params);
    }

    async end() {
      await services.end();
    }
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      /\/(?:dms-(report-(request|export|failure)|notification-(publisher|handler)|photo-resize)\/index|report-postgres)\.mjs$/.test(
        context.parentURL ?? "",
      ) &&
      [
        "pg",
        "@aws-sdk/client-dynamodb",
        "@aws-sdk/client-lambda",
        "@aws-sdk/client-s3",
        "@aws-sdk/client-sqs",
        "@aws-sdk/client-sns",
      ].includes(specifier)
    )
      return { url: import.meta.url, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
