import { ScrollView, Text, useWindowDimensions, View } from "react-native";
import { AppLogo } from "./AppLogo";
import { LinkPressable } from "./LinkPressable";
import { TourStill, WELCOME_SLIDES } from "./WelcomeTourSlides";

function Join() {
  return (
    <LinkPressable
      href="/sign-in"
      className="min-h-[52px] items-center justify-center self-start rounded-full bg-white px-8 hover:opacity-90 active:opacity-75"
    >
      <Text className="text-base font-bold text-[#0D0F14]">Get started</Text>
    </LinkPressable>
  );
}

export function LandingPage() {
  const { width } = useWindowDimensions();
  const wide = width >= 800;
  const [intro, ...chapters] = WELCOME_SLIDES;
  return (
    <ScrollView className="flex-1 bg-[#0D0F14]" bounces={false}>
      <View style={{ width: "100%", maxWidth: 1440, alignSelf: "center" }}>
        <View style={{ minHeight: wide ? 630 : 570, paddingHorizontal: wide ? "7%" : 24 }}>
          <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: wide ? 0 : 205 }}>
            <TourStill index={0} hero={wide} caption={false} />
          </View>
          <View className="flex-row items-center gap-2 py-4">
            <AppLogo size={32} />
            <Text className="flex-1 text-[22px] font-extrabold tracking-tight text-white">
              Plotlist
            </Text>
            <LinkPressable
              href="/sign-in"
              className="min-h-[44px] justify-center rounded-full bg-black/60 px-5 hover:bg-black/80"
            >
              <Text className="text-[15px] font-semibold text-white">Sign in</Text>
            </LinkPressable>
          </View>
          <View
            className="flex-1 gap-5"
            style={{
              justifyContent: wide ? "center" : "flex-end",
              maxWidth: 550,
              paddingTop: wide ? 0 : 194,
              paddingBottom: wide ? 62 : 36,
            }}
          >
            <Text
              accessibilityRole="header"
              className="font-extrabold tracking-tight text-white"
              style={{ fontSize: wide ? 76 : Math.min(44, width * 0.117), lineHeight: wide ? 80 : 49 }}
            >
              {intro.title}
            </Text>
            <Text className="max-w-[440px] text-lg leading-7 text-[#CFD4DE]">{intro.description}</Text>
            <Join />
          </View>
        </View>
        <View style={{ paddingHorizontal: wide ? "7%" : 24 }}>
          {chapters.map((slide, i) => (
            <View
              key={slide.key}
              className="border-t border-dark-border/70"
              style={{
                flexDirection: wide ? (i % 2 ? "row-reverse" : "row") : "column",
                alignItems: "center",
                gap: wide ? 64 : 18,
                paddingVertical: wide ? 48 : 28,
              }}
            >
              <View
                style={{
                  width: wide ? "48%" : "100%",
                  aspectRatio: 1.72,
                  borderRadius: 12,
                  overflow: "hidden",
                }}
              >
                <TourStill index={i + 1} />
              </View>
              <View
                className="gap-2"
                style={{
                  flex: wide ? 1 : undefined,
                  maxWidth: wide ? 420 : undefined,
                  width: wide ? undefined : "100%",
                }}
              >
                <Text className="text-sm font-semibold text-brand-300">{slide.label}</Text>
                <Text
                  accessibilityRole="header"
                  className="font-bold tracking-tight text-white"
                  style={{ fontSize: wide ? 36 : 26, lineHeight: wide ? 40 : 32 }}
                >
                  {slide.title}
                </Text>
                <Text className="text-[17px] leading-6 text-text-secondary">{slide.description}</Text>
              </View>
            </View>
          ))}
          <View className="flex-row flex-wrap items-center justify-between gap-5 border-t border-dark-border py-12">
            <Text accessibilityRole="header" className="text-3xl font-bold tracking-tight text-white">
              What are you watching?
            </Text>
            <Join />
          </View>
          <View className="flex-row flex-wrap items-center gap-x-5 border-t border-dark-border pb-8 pt-3">
            <Text className="mr-auto py-3 text-sm text-text-secondary">
              © {new Date().getFullYear()} Plotlist
            </Text>
            {(
              [
                ["Terms", "/legal/terms"],
                ["Privacy", "/legal/privacy"],
                ["Guidelines", "/legal/guidelines"],
                ["Sign in", "/sign-in"],
              ] as const
            ).map(([label, href]) => (
              <LinkPressable
                key={href}
                href={href}
                className="min-h-[44px] justify-center hover:opacity-75"
              >
                <Text className="text-sm font-medium text-text-secondary">{label}</Text>
              </LinkPressable>
            ))}
          </View>
        </View>
      </View>
    </ScrollView>
  );
}
