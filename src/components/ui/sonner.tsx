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
      visibleToasts={2}
      duration={3000}
      {...props}
    />
  );
};

export { Toaster, toast };
