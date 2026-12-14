import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { ResponsivenessCardSelector } from "../responsiveness-card-selector"; 
import { Control, UseFormReturn } from "react-hook-form";
import type { CollectiveFormInput, CollectiveFormValues } from "../simplified-collective-form";
import { getDefaultDelay } from "../collective-create-form";

interface ResponsivenessSectionProps {
  control: Control<CollectiveFormInput, unknown, CollectiveFormValues>;
  form: UseFormReturn<CollectiveFormInput, unknown, CollectiveFormValues>;
}

export function ResponsivenessSection({ control, form }: ResponsivenessSectionProps) {
  return (
    <div className="space-y-6">
      <FormField
        control={control}
        name="responsivenessMulti"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Response Time Options</FormLabel>
            <FormDescription>
              Select the response options for how quickly followers will respond to posts and comments
            </FormDescription>
            <FormControl>
              <ResponsivenessCardSelector 
                values={field.value ?? []} 
                onChange={(values) => {
                  field.onChange(values);
                  // If there's at least one value selected, use the first one to set primary responsiveness
                  if (values.length > 0) {
                    // Selector only emits the known responsiveness option ids.
                    const primary = values[0] as CollectiveFormValues['responsiveness'];
                    form.setValue('responsiveness', primary);
                    const delay = getDefaultDelay(primary);
                    form.setValue('responseDelayMin', delay.min);
                    form.setValue('responseDelayMax', delay.max);
                  }
                }}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  );
}