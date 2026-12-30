import { z } from 'zod';
import { defineTool } from '../command.ts';

export default defineTool({
  name: 'calculate',
  description: 'Perform an arithmetic operation on two numbers.',
  schema: z.object({
      operation: z.enum(['add', 'subtract', 'multiply', 'divide']),
      a: z.number(),
      b: z.number(),
    }).strict(),
  run: ({ operation, a, b }) => {
      let result: number;
      switch (operation) {
        case 'add': result = a + b; break;
        case 'subtract': result = a - b; break;
        case 'multiply': result = a * b; break;
        case 'divide':
          if (b === 0) throw new Error('Cannot divide by zero');
          result = a / b;
      }
      if (!Number.isFinite(result)) throw new Error('Result is not finite');
      return { result };
    },
  permission: 'read',
});
