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
      toastOptions={{
        // Keep classNames minimal — heavy lifting lives in src/index.css
        // under [data-sonner-toast] selectors so styling stays consistent
        // across success/error/warning/info/loading variants.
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
