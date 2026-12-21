import type {Metadata} from "next";
import PrivacyPolicy from "@/components/PrivacyPolicy";

export const metadata: Metadata = {
    title: "Privacy Policy – allchat",
    description: "How allchat collects, uses, shares and protects your information.",
};

export default function PrivacyPage() {
    return <PrivacyPolicy/>;
}
