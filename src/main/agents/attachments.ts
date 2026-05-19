import type { ChatAttachment } from "../../shared/agent.js";

export function promptWithAttachmentContext(prompt: string, attachments: ChatAttachment[] = []): string {
  const text = prompt.trim() || "请查看附件。";
  if (attachments.length === 0) return text;

  const attachmentLines = attachments.map((attachment, index) => {
    const kind = attachment.kind === "image" ? "image" : "file";
    return `${index + 1}. ${attachment.name} (${kind}) - ${attachment.path}`;
  });

  return `${text}\n\nAttached files:\n${attachmentLines.join("\n")}`;
}

export function supportedImageMediaType(attachment: ChatAttachment): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | null {
  if (attachment.mediaType === "image/png" || attachment.mediaType === "image/jpeg" || attachment.mediaType === "image/gif" || attachment.mediaType === "image/webp") {
    return attachment.mediaType;
  }
  return null;
}
