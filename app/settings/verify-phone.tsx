import { ReadingBackButton } from "../../components/ReadingHeader";
import { View } from "react-native";
import { useRouter } from "expo-router";

import { OnboardingPhoneStep } from "../../components/OnboardingPhoneStep";
import { Screen } from "../../components/Screen";

// Settings re-entry point for the optional friend-discovery phone
// verification, for people who skipped it during onboarding.
export default function VerifyPhoneScreen() {
  const router = useRouter();

  const close = async () => {
    router.back();
  };

  return (
    <Screen>
      <View className="px-6 pt-2">
        <ReadingBackButton onBack={close} />
      </View>
      <OnboardingPhoneStep showSkip={false} onDone={close} onSkip={close} />
    </Screen>
  );
}
