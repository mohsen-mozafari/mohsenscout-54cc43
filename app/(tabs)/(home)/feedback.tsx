import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { Button, Input, Label, TextArea, TextField } from 'heroui-native';
import { View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import { Screen } from '@/components/ui/Screen';

export default function Feedback() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Feedback' }} />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled">
        <View className="gap-5 p-6">
          <TextField>
            <Label>Name</Label>
            <Input value={name} onChangeText={setName} placeholder="Your name" autoComplete="name" />
          </TextField>
          <TextField>
            <Label>Email</Label>
            <Input
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
            />
          </TextField>
          <TextField isRequired>
            <Label>Message</Label>
            <TextArea value={message} onChangeText={setMessage} placeholder="What should we know?" />
          </TextField>
          <Button isDisabled={!message.trim()} onPress={() => router.back()}>
            Send
          </Button>
        </View>
      </KeyboardAwareScrollView>
    </Screen>
  );
}
