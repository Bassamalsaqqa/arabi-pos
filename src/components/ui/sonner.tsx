import { useTheme } from "next-themes";
import { Toaster as Sonner, toast } from "sonner";
import { useI18n } from "@/i18n/I18nProvider";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();
  const { dir } = useI18n();

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      dir={dir}
      position={dir === "rtl" ? "top-left" : "top-right"}
      closeButton
      richColors={false}
      className="toaster group"
      duration={4000}
      toastOptions={{
        // Heavy lifting lives in src/index.css under [data-sonner-toast] selectors.
        // We pass --toast-duration so the CSS progress bar matches the toast lifetime.
        style: { ["--toast-duration" as string]: "4000ms" } as React.CSSProperties,
        classNames: {
          toast: "group toast",
          title: "toast-title",
          description: "toast-description",
          actionButton: "toast-action",
          cancelButton: "toast-cancel",
          closeButton: "toast-close",
        },
      }}
      {...props}
    />
  );
};

export { Toaster, toast };
