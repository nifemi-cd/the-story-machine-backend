import { CreateCommentDto } from './create-comment.dto.js';

// editing follows the same rules as posting. not a PartialType because text
// is the only field, so it's always required
export class UpdateCommentDto extends CreateCommentDto {}
