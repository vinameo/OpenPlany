import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { englishConstraintMessage } from '../../../common/validationTesting.js';
import { ListAdminAiAgentsQueryDto } from './listAdminAiAgentsQuery.dto.js';

async function check(plain: Record<string, unknown>) {
  const dto = plainToInstance(ListAdminAiAgentsQueryDto, plain);
  const errors = await validate(dto, { stopAtFirstError: true });
  const messages = Object.fromEntries(
    errors.map((error) => [
      error.property,
      englishConstraintMessage(Object.values(error.constraints ?? {})[0]),
    ]),
  );
  return { dto, messages, errors };
}

describe('ListAdminAiAgentsQueryDto looping filter — TC03', () => {
  it('TC03: accepts true/1 as true and false/0/omitted as unfiltered', async () => {
    for (const accepted of ['true', '1']) {
      const { dto, messages } = await check({ looping: accepted });
      expect(messages).toEqual({});
      expect(dto.looping).toBe(true);
    }
    for (const accepted of ['false', '0']) {
      const { dto, messages } = await check({ looping: accepted });
      expect(messages).toEqual({});
      expect(dto.looping).toBe(false);
    }
    const omitted = await check({});
    expect(omitted.messages).toEqual({});
    expect(omitted.dto.looping).toBeUndefined();
  });

  it('TC03: rejects malformed looping values with aiAgent:errors.loopingFilterInvalid', async () => {
    for (const malformed of ['yes', '2', 'truee']) {
      const { messages } = await check({ looping: malformed });
      expect(messages.looping).toBe('Choose a valid looping filter');
    }
  });
});
