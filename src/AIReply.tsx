import { memo } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";

// Keep remote media and navigation out of model-generated replies.
export const AIReply = memo(function AIReply({ text }: { text: string }) {
  return (
    <div className="ai-reply">
      <Markdown
        skipHtml
        remarkPlugins={[gfm]}
        components={{
          a: ({ children }) => <span>{children}</span>,
          img: ({ alt }) => <span>{alt}</span>,
          table: ({ children }) => (
            <div className="ai-table" tabIndex={0}>
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
});
