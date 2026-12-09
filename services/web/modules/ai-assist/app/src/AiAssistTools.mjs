/**
 * Tools that the model can call in the chat (Ollama function calling).
 *
 * The browser runs them, with the permissions of the user: it reads the files
 * of the project, and makes the edits in the editor, like the user would, so
 * that collaborators see them and they can be undone.
 */
export const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description:
        'List the files of the project (paths relative to the project root). Text files can be read and edited; other files (images, PDFs...) can only be referenced.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        'Read a text file of the project. Long files are returned in parts: use start_line and end_line to read the rest.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description:
              'Path of the file, e.g. main.tex or chapters/intro.tex',
          },
          start_line: {
            type: 'integer',
            description: 'First line to read (default 1)',
          },
          end_line: {
            type: 'integer',
            description: 'Last line to read (default: up to the read limit)',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_project',
      description:
        'Search a text in all the text files of the project (case insensitive). Returns the matching lines as path:line: text.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Text to search' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description:
        'Edit a text file of the project: replace old_text, which must appear exactly once in the file (copy it exactly from the file, without line numbers, with enough lines to make it unique), with new_text. To delete text, use an empty new_text. To add text, include in old_text the lines next to where it goes. The user may reject the edit.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path of the file' },
          old_text: {
            type: 'string',
            description: 'Exact text to replace (unique in the file)',
          },
          new_text: { type: 'string', description: 'Text to put instead' },
        },
        required: ['path', 'old_text', 'new_text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_file',
      description:
        'Create a new text file in the project with the given content. Its folder must exist. Remember to \\input or \\include it where needed. The user may reject it.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Path of the new file, e.g. chapters/results.tex',
          },
          content: { type: 'string', description: 'Content of the file' },
        },
        required: ['path', 'content'],
      },
    },
  },
]

export const TOOL_NAMES = TOOLS.map(tool => tool.function.name)

export const AGENT_INSTRUCTIONS = `You can use tools to work with the files of the user's LaTeX project: list them, read them, search in them, edit them and create new ones.
- Read a file (or the relevant part) before editing it, and copy old_text exactly from it.
- Make focused edits: change only what is needed, one edit_file call for each separate change. Never rewrite a whole file to change a part of it.
- When the user asks for a change in the project, make it with edit_file or create_file instead of only showing the code, and do all the steps that were asked before answering.
- Do not ask the user for permission before an edit: the editor already asks the user to accept or reject each change.
- Write code that fits the document (for example, \\section and not \\chapter in the article class).
- If a tool returns an error, correct the call (for example, read the file again and copy old_text exactly) and try again.
- Never say that a file was changed unless edit_file or create_file answered that the change was applied.
- After using tools, tell the user briefly what you did. If the user rejects an edit, do not insist: ask what they want instead.
- Answer questions directly when no tool is needed.`
