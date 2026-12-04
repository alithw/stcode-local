import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Check, Copy } from 'lucide-react';
import { DiagramRenderer } from './DiagramRenderer';
import { HighlightedCode } from './HighlightedCode';

function extractCodeText(children: React.ReactNode): string {
  if (Array.isArray(children)) {
    return children.map((c) => (c == null ? '' : String(c))).join('').replace(/\n$/, '');
  }
  return String(children ?? '').replace(/\n$/, '');
}

function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const match = /language-([\w+-]+)/.exec(className || '');
  const lang = match ? match[1] : '';
  const codeText = String(children ?? '').replace(/\n$/, '');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="my-4 rounded-lg border border-slate-200/90 dark:border-[#30363D] overflow-hidden bg-[#F8FAFC] dark:bg-[#0D1117]">
      <div className="flex items-center justify-between px-3 py-1.5 bg-recessed-light dark:bg-recessed-dark border-b border-slate-200/80 dark:border-[#30363D]">
        <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {lang || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Đã sao chép</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Sao chép</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-[1.6] font-mono text-slate-800 dark:text-slate-200">
        <HighlightedCode code={codeText} language={lang} />
      </pre>
    </div>
  );
}

export function MarkdownView({
  content,
  className = '',
}: {
  content: string;
  className?: string;
}) {
  if (!content) return null;

  return (
    <div className={`markdown-editorial ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          pre({ children }) {
            const child = React.Children.toArray(children)[0];
            if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
              const cls = child.props.className || '';
              if (/\blanguage-stdiagram\b/i.test(cls)) {
                return <DiagramRenderer spec={extractCodeText(child.props.children)} />;
              }
              return (
                <CodeBlock className={cls}>
                  {child.props.children}
                </CodeBlock>
              );
            }
            return <pre>{children}</pre>;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
